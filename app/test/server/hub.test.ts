import { cleanup } from "@testing-library/react"
import _ from "lodash"

import {
  changeLabelProps,
  deleteLabels,
  goToItem
} from "../../src/action/common"
import { index2str } from "../../src/common/util"
import { EventName } from "../../src/const/connection"
import { serverConfig } from "../../src/server/defaults"
import { FileStorage } from "../../src/server/file_storage"
import { Hub } from "../../src/server/hub"
import { ProjectStore } from "../../src/server/project_store"
import { RedisCache } from "../../src/server/redis_cache"
import { RedisClient } from "../../src/server/redis_client"
import { RedisPubSub } from "../../src/server/redis_pub_sub"
import { UserManager } from "../../src/server/user_manager"
import { updateState } from "../../src/server/util"
import {
  ActionPacketType,
  RegisterMessageType,
  SyncActionMessageType
} from "../../src/types/message"
import { BaseAction } from "../../src/types/action"
import { StateMetadata } from "../../src/types/project"
import { State } from "../../src/types/state"
import { getInitialState, getRandomBox2dAction } from "./util/util"

jest.mock("../../src/server/file_storage")
jest.mock("../../src/server/path")
jest.mock("../../src/server/project_store")
jest.mock("../../src/server/user_manager")
jest.mock("../../src/server/redis_client")
jest.mock("../../src/server/redis_pub_sub")

let projectName: string
let taskIndex: number
let taskId: string
let sessionId: string
let userId: string
let actionListId: string
let mockStorage: FileStorage
let mockProjectStore: ProjectStore
let mockUserManager: UserManager
let mockPubSub: RedisPubSub
let hub: Hub
const broadcastFunc = jest.fn()
const socketId = "socketId"
const mockSocket = {
  on: jest.fn(),
  emit: jest.fn(),
  join: jest.fn(),
  broadcast: {
    to: jest.fn().mockImplementation(() => {
      return {
        emit: broadcastFunc
      }
    })
  },
  id: socketId
}

beforeAll(() => {
  projectName = "testProject"
  taskIndex = 0
  taskId = index2str(taskIndex)
  sessionId = "testSessionId"
  userId = "testUserId"
  actionListId = "actionListId"

  mockStorage = new FileStorage("fakeDataDir")
  const client = new RedisClient(serverConfig.redis)
  const redisStore = new RedisCache(serverConfig.redis, mockStorage, client)
  mockPubSub = new RedisPubSub(client)
  mockProjectStore = new ProjectStore(mockStorage, redisStore)
  mockUserManager = new UserManager(mockProjectStore)
  hub = new Hub(serverConfig, mockProjectStore, mockUserManager, mockPubSub)
})

afterEach(cleanup)

beforeEach(() => {
  jest.clearAllMocks()

  mockProjectStore.loadState = jest.fn().mockImplementation(() => {
    return getInitialState(sessionId)
  })

  const initialMetadata = {
    projectName,
    taskId,
    actionIds: {}
  }
  mockProjectStore.loadStateMetadata = jest.fn().mockImplementation(() => {
    return _.cloneDeep(initialMetadata)
  })
})

describe("a server for embedded edit sessions only", () => {
  const embedName = "embed_550e8400-e29b-41d4-a716-446655440000"
  let embedHub: Hub

  beforeEach(() => {
    embedHub = new Hub(
      {
        ...serverConfig,
        embed: {
          only: true,
          cleanupIntervalMinutes: 60,
          sessionTtlMinutes: 1440
        }
      },
      mockProjectStore,
      mockUserManager,
      mockPubSub
    )
    mockProjectStore.saveState = jest.fn()
  })

  const registerData = (name: string, index: unknown): RegisterMessageType => ({
    projectName: name,
    taskIndex: index as number,
    sessionId,
    userId,
    address: "",
    bot: false
  })
  const actionData = (name: string, task: string): SyncActionMessageType => ({
    projectName: name,
    taskId: task,
    sessionId,
    actions: { actions: [getRandomBox2dAction()], id: actionListId },
    bot: false
  })

  test.each([
    ["testProject", 0],
    ["embed_", 0],
    ["embed_not-a-uuid", 0],
    [`${embedName}/../other`, 0],
    [`../projects/${embedName}`, 0],
    [embedName, "../../../other"]
  ])("register refuses %s, task %s", async (name, index) => {
    await expect(
      embedHub.register(registerData(name, index), mockSocket)
    ).rejects.toThrow("refused")
    expect(mockUserManager.registerUser).not.toHaveBeenCalled()
    expect(mockProjectStore.loadState).not.toHaveBeenCalled()
    expect(mockSocket.join).not.toHaveBeenCalled()
    expect(mockSocket.emit).not.toHaveBeenCalled()
  })

  test.each([
    ["testProject", "000000"],
    [`${embedName}/..`, "000000"],
    [embedName, "../../other/saved/000000"],
    [embedName, ""]
  ])("an edit of %s, task %s, is refused", async (name, task) => {
    await expect(
      embedHub.actionUpdate(actionData(name, task), mockSocket)
    ).rejects.toThrow("refused")
    expect(mockProjectStore.loadStateMetadata).not.toHaveBeenCalled()
    expect(mockProjectStore.saveState).not.toHaveBeenCalled()
    expect(mockSocket.broadcast.to).not.toHaveBeenCalled()
  })

  test("an edit session registers and is edited", async () => {
    await embedHub.register(registerData(embedName, 0), mockSocket)
    expect(mockProjectStore.loadState).toHaveBeenCalledWith(embedName, taskId)
    await embedHub.actionUpdate(actionData(embedName, taskId), mockSocket)
    expect(mockProjectStore.saveState).toHaveBeenCalledTimes(1)
  })
})

describe("a server for every project", () => {
  test.each([
    ["../../other/projects/x", "000000"],
    ["a/b", "000000"],
    ["", "000000"],
    ["testProject", "../../other"],
    ["testProject", "0"]
  ])("an edit of %j, task %j, is refused", async (name, task) => {
    await expect(
      hub.actionUpdate(
        {
          projectName: name,
          taskId: task,
          sessionId,
          actions: { actions: [getRandomBox2dAction()], id: actionListId },
          bot: false
        },
        mockSocket
      )
    ).rejects.toThrow("refused")
    expect(mockProjectStore.loadStateMetadata).not.toHaveBeenCalled()
  })

  test("registering outside the projects folder is refused", async () => {
    await expect(
      hub.register(
        {
          projectName: "../../other/projects/x",
          taskIndex: 0,
          sessionId,
          userId,
          address: "",
          bot: false
        },
        mockSocket
      )
    ).rejects.toThrow("refused")
    expect(mockProjectStore.loadState).not.toHaveBeenCalled()
  })
})

describe("edits that reach the server together", () => {
  /** a store whose loads and saves take time, as the real one */
  function slowStore(): { state: State; saves: number } {
    const held = { state: getInitialState(sessionId), saves: 0 }
    let metadata: StateMetadata = { projectName, taskId, actionIds: {} }
    const later = async (): Promise<void> =>
      await new Promise((resolve) => setTimeout(resolve, 5))
    mockProjectStore.loadState = jest.fn().mockImplementation(async () => {
      const loaded = _.cloneDeep(held.state)
      await later()
      return loaded
    })
    mockProjectStore.loadStateMetadata = jest
      .fn()
      .mockImplementation(async () => {
        const loaded = _.cloneDeep(metadata)
        await later()
        return loaded
      })
    mockProjectStore.saveState = jest
      .fn()
      .mockImplementation(
        async (state: State, _p: string, _t: string, meta: StateMetadata) => {
          await later()
          held.state = state
          metadata = meta
          held.saves += 1
        }
      )
    return held
  }

  const send = async (action: BaseAction, id: string): Promise<void> =>
    await hub.actionUpdate(
      {
        projectName,
        taskId,
        sessionId,
        actions: { actions: [action], id },
        bot: false
      },
      mockSocket
    )

  test("none is lost, and each is confirmed", async () => {
    const held = slowStore()
    await Promise.all(
      ["a", "b", "c"].map(async (id) => await send(getRandomBox2dAction(), id))
    )
    expect(Object.keys(held.state.task.items[0].labels)).toHaveLength(3)
    const confirmed = mockSocket.emit.mock.calls.map((c) => c[1].actions.id)
    expect(confirmed).toEqual(["a", "b", "c"])
  })

  test("a line added and deleted at once does not stop the edits", async () => {
    const held = slowStore()
    const add = getRandomBox2dAction()
    const labelId = add.labels[0][0].id
    await Promise.all([
      send(add, "add"),
      send(deleteLabels([0], [[labelId]]), "delete"),
      send(deleteLabels([0], [[labelId]]), "delete again"),
      send(getRandomBox2dAction(), "next")
    ])
    expect(Object.keys(held.state.task.items[0].labels)).toHaveLength(1)
    const confirmed = mockSocket.emit.mock.calls.map((c) => c[1].actions.id)
    expect(confirmed).toEqual(["add", "delete", "delete again", "next"])
  })

  test("an edit that fails does not stop the ones after it", async () => {
    const held = slowStore()
    const good = mockProjectStore.saveState
    mockProjectStore.saveState = jest
      .fn()
      .mockRejectedValueOnce(new Error("store away"))
      .mockImplementation(good)
    const first = send(getRandomBox2dAction(), "fails")
    const second = send(getRandomBox2dAction(), "works")
    await expect(first).rejects.toThrow("store away")
    await second
    expect(Object.keys(held.state.task.items[0].labels)).toHaveLength(1)
  })

  test("a storage call that hangs does not freeze the task, nor saves when it settles late", async () => {
    const held = slowStore()
    const good = mockProjectStore.loadState
    const stale = _.cloneDeep(held.state)
    mockProjectStore.loadState = jest
      .fn()
      .mockImplementationOnce(
        async () =>
          await new Promise((resolve) => setTimeout(() => resolve(stale), 400))
      )
      .mockImplementation(good)
    const before = hub.taskWorkTimeoutMs
    hub.taskWorkTimeoutMs = 100
    try {
      const hung = send(getRandomBox2dAction(), "hangs")
      const next = send(getRandomBox2dAction(), "next")
      await expect(hung).rejects.toThrow("given up")
      await next
      // (the given-up load settles later, with the old state: never saved)
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(Object.keys(held.state.task.items[0].labels)).toHaveLength(1)
      expect(held.saves).toBe(1)
      const confirmed = mockSocket.emit.mock.calls.map((c) => c[1].actions.id)
      expect(confirmed).toEqual(["next"])
    } finally {
      hub.taskWorkTimeoutMs = before
    }
  })

  test("an edit to a line deleted meanwhile is left out, its packet still confirmed", async () => {
    const held = slowStore()
    const add = getRandomBox2dAction()
    const labelId = add.labels[0][0].id
    await send(add, "add")
    await send(deleteLabels([0], [[labelId]]), "delete")
    await send(changeLabelProps(0, labelId, { category: [1] }), "change")
    expect(Object.keys(held.state.task.items[0].labels)).toHaveLength(0)
    const confirmed = mockSocket.emit.mock.calls.map((c) => c[1].actions.id)
    expect(confirmed).toEqual(["add", "delete", "change"])
  })
})

describe("Test hub functionality", () => {
  test("Test registration", async () => {
    const data: RegisterMessageType = {
      projectName,
      taskIndex,
      sessionId,
      userId,
      address: "",
      bot: false
    }
    await hub.register(data, mockSocket)
    expect(mockUserManager.registerUser).toBeCalledWith(
      socketId,
      projectName,
      userId
    )
    expect(mockPubSub.publishRegisterEvent).toBeCalledWith(data)
    expect(mockSocket.join).toBeCalled()
    expect(mockSocket.emit).toBeCalledWith(
      EventName.REGISTER_ACK,
      getInitialState(sessionId)
    )
  })

  test("Test task action update saves data and broadcasts", async () => {
    // Mock date for action timestamp
    const constantDate = Date.now()
    const dateFn = Date.now
    Date.now = jest.fn(() => {
      return constantDate
    })

    // Make a task action
    const action = getRandomBox2dAction()
    const data: SyncActionMessageType = {
      projectName,
      taskId,
      sessionId,
      actions: {
        actions: [action],
        id: actionListId
      },
      bot: false
    }

    // Send the action
    await hub.actionUpdate(data, mockSocket)

    // Test that state/metadata updated correctly
    const newMetadata = {
      projectName,
      taskId,
      actionIds: {
        actionListId: [constantDate]
      }
    }
    const newState = updateState(getInitialState(sessionId), [action])
    expect(mockProjectStore.saveState).toBeCalledWith(
      newState,
      projectName,
      taskId,
      newMetadata
    )

    // Test that actions were broadcast correctly
    const newAction = _.cloneDeep(action)
    newAction.timestamp = constantDate
    const newPacket: ActionPacketType = {
      actions: [newAction],
      id: actionListId
    }
    expect(broadcastFunc).toBeCalledWith(
      EventName.ACTION_BROADCAST,
      packetToMessage(newPacket)
    )
    expect(mockSocket.emit).toBeCalledWith(
      EventName.ACTION_BROADCAST,
      packetToMessage(newPacket)
    )

    // Restore the date function
    Date.now = dateFn
  })

  test("Non-task action just echoes", async () => {
    // Make a non-task action
    const action = goToItem(0)
    const data: SyncActionMessageType = {
      projectName,
      taskId,
      sessionId,
      actions: {
        actions: [action],
        id: actionListId
      },
      bot: false
    }
    await hub.actionUpdate(data, mockSocket)
    expect(mockProjectStore.saveState).not.toBeCalled()
    expect(broadcastFunc).not.toBeCalled()
    expect(mockSocket.emit).toBeCalledWith(EventName.ACTION_BROADCAST, data)
  })

  test("If saved, repeated message does not save again", async () => {
    // Make a task action
    const action = getRandomBox2dAction()
    const data: SyncActionMessageType = {
      projectName,
      taskId,
      sessionId,
      actions: {
        actions: [action],
        id: actionListId
      },
      bot: false
    }

    // Send message for the first time
    await hub.actionUpdate(data, mockSocket)

    expect(mockProjectStore.saveState).toHaveBeenCalledTimes(1)
    expect(broadcastFunc).toHaveBeenCalledTimes(1)
    expect(mockSocket.emit).toHaveBeenCalledTimes(1)
    const packet: ActionPacketType = mockSocket.emit.mock.calls[0][1].actions
    const timestamp = packet.actions[0].timestamp

    // Send message for the second time, using updates values
    const newState = updateState(getInitialState(sessionId), [action])
    const newMetadata: StateMetadata = {
      projectName,
      taskId,
      actionIds: {
        actionListId: [timestamp]
      }
    }
    mockProjectStore.loadState = jest.fn().mockImplementation(() => {
      return newState
    })
    mockProjectStore.loadStateMetadata = jest.fn().mockImplementation(() => {
      return newMetadata
    })

    await hub.actionUpdate(data, mockSocket)

    expect(mockProjectStore.saveState).toHaveBeenCalledTimes(1)
    expect(broadcastFunc).toHaveBeenCalledTimes(2)
    expect(mockSocket.emit).toHaveBeenCalledTimes(2)

    // Verify that the actions have the same timestamps in both emit calls
    const calls = mockSocket.emit.mock.calls
    expect(calls[0]).toStrictEqual(calls[1])
  })

  test("If crash before saving, saves again", async () => {
    // Make a task action
    const action = getRandomBox2dAction()
    const data: SyncActionMessageType = {
      projectName,
      taskId,
      sessionId,
      actions: {
        actions: [action],
        id: actionListId
      },
      bot: false
    }

    await hub.actionUpdate(data, mockSocket)
    expect(mockProjectStore.saveState).toHaveBeenCalledTimes(1)
    expect(broadcastFunc).toHaveBeenCalledTimes(1)
    expect(mockSocket.emit).toHaveBeenCalledTimes(1)

    // Model crash by not updating state or metadata that gets loaded
    await hub.actionUpdate(data, mockSocket)

    expect(mockProjectStore.saveState).toHaveBeenCalledTimes(2)
    expect(broadcastFunc).toHaveBeenCalledTimes(2)
    expect(mockSocket.emit).toHaveBeenCalledTimes(2)
  })
})

/**
 * Convert action packet to sync message
 *
 * @param packet
 */
function packetToMessage(packet: ActionPacketType): SyncActionMessageType {
  return {
    actions: packet,
    projectName,
    sessionId,
    taskId: index2str(taskIndex),
    bot: false
  }
}
