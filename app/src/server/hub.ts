import _ from "lodash"
import socketio from "socket.io"

import { index2str } from "../common/util"
import * as actionConsts from "../const/action"
import { EventName } from "../const/connection"
import { ServerConfig } from "../types/config"
import { RegisterMessageType, SyncActionMessageType } from "../types/message"
import { StateMetadata } from "../types/project"
import Logger from "./logger"
import { isEmbedProjectName, isSingleFolderName, isTaskId } from "./names"
import * as path from "./path"
import { ProjectStore } from "./project_store"
import { RedisPubSub } from "./redis_pub_sub"
import { SocketServer } from "./socket_interface"
import { UserManager } from "./user_manager"
import { initSessionId, updateStateTimestamp } from "./util"

/** Longest time one piece of work on a task's saved state may take (ms). */
export const TASK_WORK_TIMEOUT_MS = 30000

/**
 * The promise's result, or an error when it has not settled within ms
 *
 * @param promise
 * @param ms
 * @param what
 * @param onTimeout called when it is given up
 */
async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  what: string,
  onTimeout: () => void
): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout()
      reject(new Error(`work on ${what} took over ${ms} ms: given up`))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/**
 * Wraps socket.io handlers for saving, loading, and synchronization
 */
export class Hub {
  /** flag for sync */
  protected sync: boolean
  /** flag for bots */
  protected bots: boolean
  /** flag for autosave */
  protected autosave: boolean
  /** whether only embedded edit sessions may be opened and edited */
  protected embedOnly: boolean
  /** the project store */
  protected projectStore: ProjectStore
  /** the user manager */
  protected userManager: UserManager
  /** the redis message broker */
  protected publisher: RedisPubSub
  /** per task, the work on its saved state that is running or waiting */
  private readonly taskQueues: Map<string, Promise<void>> = new Map()
  /** longest time one piece of work on a task's saved state may take (ms) */
  public taskWorkTimeoutMs = TASK_WORK_TIMEOUT_MS

  /**
   * Constructor
   *
   * @param config
   * @param projectStore
   * @param userManager
   * @param publisher
   */
  constructor(
    config: ServerConfig,
    projectStore: ProjectStore,
    userManager: UserManager,
    publisher: RedisPubSub
  ) {
    this.sync = config.mode.sync
    this.autosave = config.mode.autosave
    this.bots = config.bot.on
    this.embedOnly = config.embed?.only === true
    this.projectStore = projectStore
    this.userManager = userManager
    this.publisher = publisher
  }

  /**
   * Listens for websocket connections
   *
   * @param io
   */
  public async listen(io: socketio.Server): Promise<void> {
    io.on(EventName.CONNECTION, this.registerNewSocket.bind(this))
  }

  /**
   * Registers new socket's listeners
   *
   * @param socket
   */
  public registerNewSocket(socket: SocketServer): void {
    socket.on(EventName.REGISTER, async (data: RegisterMessageType) => {
      try {
        await this.register(data, socket)
      } catch (error) {
        Logger.error(error as Error)
      }
    })

    socket.on(EventName.ACTION_SEND, async (data: SyncActionMessageType) => {
      try {
        await this.actionUpdate(data, socket)
      } catch (error) {
        Logger.error(error as Error)
      }
    })

    socket.on(EventName.DISCONNECT, async () => {
      try {
        await this.userManager.deregisterUser(socket.id)
      } catch (error) {
        Logger.error(error as Error)
      }
    })
  }

  /**
   * Stop a message whose project name or task id is not one: both end up in
   * storage paths. When the server serves only embedded edit sessions, a
   * message for anything else is stopped too.
   *
   * @param projectName
   * @param taskId
   */
  private checkTaskAllowed(projectName: unknown, taskId: unknown): void {
    if (!isSingleFolderName(projectName) || !isTaskId(taskId)) {
      throw new Error("Socket message refused: not a project and task")
    }
    if (this.embedOnly && !isEmbedProjectName(projectName)) {
      throw new Error("Socket message refused: not an edit session")
    }
  }

  /**
   * Load the correct state and subscribe to redis
   *
   * @param data
   * @param socket
   */
  public async register(
    data: RegisterMessageType,
    socket: SocketServer
  ): Promise<void> {
    const projectName = data.projectName
    const taskId = index2str(data.taskIndex)
    this.checkTaskAllowed(projectName, taskId)
    const sessionId = initSessionId(data.sessionId)

    await this.userManager.registerUser(socket.id, projectName, data.userId)

    // (after the edits before it are saved, so a session that connects again
    // gets a state with all of them)
    const state = await this.inTaskOrder(
      projectName,
      taskId,
      async () => await this.projectStore.loadState(projectName, taskId)
    )
    state.session.id = sessionId
    state.task.config.autosave = this.autosave
    state.task.config.bots = this.bots

    // Connect socket to others in the same room
    const room = path.getRoomName(projectName, taskId, this.sync, sessionId)
    socket.join(room)
    // Send backend state to newly registered socket
    socket.emit(EventName.REGISTER_ACK, state)
    // Notify other processes of registration
    this.publisher.publishRegisterEvent(data)
  }

  /**
   * Run work on a task's saved state after the work on it that came before.
   * An edit loads the state, changes it and saves it: two edits at the same
   * time would start from the same state and the second save would drop the
   * first edit. That happens whenever edits arrive together, as after a short
   * network stall.
   *
   * The order holds inside one server process only: the queue is kept in
   * memory. Several processes sharing Redis would need a lock per task in
   * Redis (or a compare-and-set on a state version); we run one process.
   *
   * Each piece of work may take taskWorkTimeoutMs at most: then it is
   * given up (its caller gets an error) and the work after it goes on, so
   * one storage call that never settles cannot freeze the task. The work is
   * told (its `alive` turns false), so if the call settles later it neither
   * saves nor answers: it would write an old state over the edits after it.
   *
   * @param projectName
   * @param taskId
   * @param work called with `alive`: false once the work is given up
   */
  private async inTaskOrder<T>(
    projectName: string,
    taskId: string,
    work: (alive: () => boolean) => Promise<T>
  ): Promise<T> {
    const key = `${projectName}/${taskId}`
    const before = this.taskQueues.get(key) ?? Promise.resolve()
    let givenUp = false
    const result = before.then(
      async () =>
        await withTimeout(
          work(() => !givenUp),
          this.taskWorkTimeoutMs,
          key,
          () => {
            givenUp = true
          }
        )
    )
    // (a failed edit does not stop the ones after it)
    const done = result.then(
      () => {},
      () => {}
    )
    this.taskQueues.set(key, done)
    try {
      return await result
    } finally {
      if (this.taskQueues.get(key) === done) {
        this.taskQueues.delete(key)
      }
    }
  }

  /**
   * Updates the state with the action, and broadcasts action. The edits of a
   * task are saved one at a time, in the order they arrive.
   *
   * @param data
   * @param socket
   */
  public async actionUpdate(
    data: SyncActionMessageType,
    socket: SocketServer
  ): Promise<void> {
    this.checkTaskAllowed(data.projectName, data.taskId)
    await this.inTaskOrder(
      data.projectName,
      data.taskId,
      async (alive) => await this.applyActions(data, socket, alive)
    )
  }

  /**
   * Apply one packet of actions to the saved state and answer it
   *
   * @param data
   * @param socket
   * @param alive false once the work was given up: then nothing is saved or answered
   */
  private async applyActions(
    data: SyncActionMessageType,
    socket: SocketServer,
    alive: () => boolean = () => true
  ): Promise<void> {
    const projectName = data.projectName
    const taskId = data.taskId
    const sessionId = data.sessionId
    const actions = data.actions.actions
    const actionPacketId = data.actions.id
    const triggerId = data.actions.triggerId

    const room = path.getRoomName(projectName, taskId, this.sync, sessionId)

    const taskActions = actions.filter((action) => {
      return actionConsts.isTaskAction(action)
    })
    const actionTypes = Array.from(new Set(actions.map((a) => a.type)).values())

    Logger.debug(
      `Received ${actions.length} actions and ` +
        `${taskActions.length} task actions from Session ` +
        `${sessionId}. The action types are [${actionTypes.join(", ")}].`
    )

    // Load IDs of actions that have been processed already
    const redisMetadata = await this.projectStore.loadStateMetadata(
      projectName,
      taskId
    )
    const actionIdsSaved = redisMetadata.actionIds
    if (!(actionPacketId in actionIdsSaved) && taskActions.length > 0) {
      const state = await this.projectStore.loadState(projectName, taskId)
      const [newState, timestamps] = updateStateTimestamp(state, taskActions)

      // Mark the id as saved, and store the timestamps
      actionIdsSaved[actionPacketId] = timestamps
      const stateMetadata: StateMetadata = {
        projectName,
        taskId,
        actionIds: actionIdsSaved
      }

      if (!alive()) {
        return
      }
      await this.projectStore.saveState(
        newState,
        projectName,
        taskId,
        stateMetadata
      )
    } else if (taskActions.length > 0) {
      // If actions were already saved, apply the old timestamps
      const timestamps = actionIdsSaved[actionPacketId]
      for (let actionInd = 0; actionInd < taskActions.length; actionInd++) {
        taskActions[actionInd].timestamp = timestamps[actionInd]
      }
    }

    if (!alive()) {
      return
    }
    if (taskActions.length > 0) {
      // Broadcast task actions to all other sessions in room
      const taskActionMsg: SyncActionMessageType = _.cloneDeep(data)
      taskActionMsg.actions = {
        actions: taskActions,
        id: actionPacketId,
        triggerId
      }
      // Broadcast task actions to all other sessions in room
      socket.broadcast.to(room).emit(EventName.ACTION_BROADCAST, taskActionMsg)
    }
    // Echo everything to original session
    socket.emit(EventName.ACTION_BROADCAST, data)
  }
}
