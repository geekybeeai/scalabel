import { Request, Response } from "express"
import * as fs from "fs-extra"
import * as path from "path"

import { addLabelsToItem } from "../../src/action/common"
import { makeLabel } from "../../src/functional/states"
import { serverConfig } from "../../src/server/defaults"
import { FileStorage } from "../../src/server/file_storage"
import { Hub } from "../../src/server/hub"
import { Listeners } from "../../src/server/listeners"
import { getSaveDir, getTestDir } from "../../src/server/path"
import { ProjectStore } from "../../src/server/project_store"
import { RedisCache } from "../../src/server/redis_cache"
import { RedisClient } from "../../src/server/redis_client"
import { RedisPubSub } from "../../src/server/redis_pub_sub"
import { SocketServer } from "../../src/server/socket_interface"
import { UserManager } from "../../src/server/user_manager"

jest.mock("../../src/server/redis_client")

const sessionId = "550e8400-e29b-41d4-a716-446655440040"
const projectName = `embed_${sessionId}`
const taskId = "000000"

/** what the export answers */
interface Answer {
  /** the status */
  status: number
  /** the body */
  body: string
}

describe("a saved state that cannot be read", () => {
  let dataDir: string
  let saveDir: string
  let storage: FileStorage
  let redisStore: RedisCache
  let projectStore: ProjectStore
  let listeners: Listeners

  beforeEach(async () => {
    dataDir = getTestDir("saved-state-data")
    saveDir = path.join(dataDir, getSaveDir(projectName, taskId))
    storage = new FileStorage(dataDir)
    const client = new RedisClient(serverConfig.redis)
    redisStore = new RedisCache(serverConfig.redis, storage, client)
    // (a Redis that keeps what it is given, and has lost all of it at first)
    const held = new Map<string, string>()
    jest
      .spyOn(client, "get")
      .mockImplementation(async (key) => held.get(key) ?? null)
    jest
      .spyOn(redisStore, "setMulti")
      .mockImplementation(async (keys, values) => {
        keys.forEach((key, i) => held.set(key, values[i]))
      })
    projectStore = new ProjectStore(storage, redisStore)
    listeners = new Listeners(
      projectStore,
      new UserManager(projectStore, false),
      serverConfig
    )
    const res = {
      status: () => res,
      send: () => res,
      json: () => res
    } as unknown as Response
    await listeners.openEditSessionHandler(
      {
        method: "POST",
        query: {},
        body: {
          sessionId,
          annotations: {
            frames: [{ name: "x.png", url: "x.png", labels: [] }],
            config: { categories: [{ name: "lane" }], attributes: [] }
          }
        }
      } as unknown as Request,
      res
    )
    held.clear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
    fs.removeSync(dataDir)
  })

  const exported = async (): Promise<Answer> => {
    const answer = { status: 200, body: "" }
    const res = {
      status: (code: number) => {
        answer.status = code
        return res
      },
      send: (body: string) => {
        answer.body = body
        return res
      },
      attachment: () => res,
      end: (body: Buffer) => {
        answer.body = body.toString()
      }
    } as unknown as Response
    await listeners.getExportHandler(
      {
        method: "GET",
        query: { project_name: projectName }
      } as unknown as Request,
      res
    )
    return answer
  }

  const putSaved = (value: string): void =>
    fs.outputFileSync(path.join(saveDir, "2026-01-01_00-00-00.json"), value)

  test("nothing saved yet: the task as it was created", async () => {
    const state = await projectStore.loadState(projectName, taskId)
    expect(state.task.config.taskId).toBe(taskId)
    expect((await exported()).status).toBe(200)
  })

  test("a file that fails to load is an error, also when Redis missed it", async () => {
    // (a folder in the place of the file: it is listed, and cannot be read)
    fs.ensureDirSync(path.join(saveDir, "2026-01-01_00-00-00.json"))
    await expect(projectStore.loadState(projectName, taskId)).rejects.toThrow(
      "EISDIR"
    )
    jest.spyOn(redisStore, "get").mockResolvedValue(null)
    await expect(projectStore.loadState(projectName, taskId)).rejects.toThrow(
      "EISDIR"
    )
    const answer = await exported()
    expect(answer.status).toBe(500)
    expect(answer.body).not.toContain("frames")
  })

  test("a saved folder that cannot be listed is an error", async () => {
    jest.spyOn(redisStore, "get").mockResolvedValue(null)
    jest.spyOn(storage, "listKeys").mockRejectedValue(new Error("storage away"))
    await expect(projectStore.loadState(projectName, taskId)).rejects.toThrow(
      "storage away"
    )
  })

  test.each(["", '{"task": {"con', "null"])(
    "a file holding %j is an error, and no edit is saved over it",
    async (value) => {
      putSaved(value)
      // (the second time it comes from Redis)
      for (let i = 0; i < 2; i += 1) {
        await expect(
          projectStore.loadState(projectName, taskId)
        ).rejects.toThrow("cannot be read")
      }
      expect((await exported()).status).toBe(500)

      const save = jest.spyOn(projectStore, "saveState")
      const hub = new Hub(
        serverConfig,
        projectStore,
        new UserManager(projectStore, false),
        {} as unknown as RedisPubSub
      )
      const emit = jest.fn()
      const socket: unknown = { emit, broadcast: { to: () => ({ emit }) } }
      await expect(
        hub.actionUpdate(
          {
            projectName,
            taskId,
            sessionId,
            actions: {
              actions: [addLabelsToItem(0, [makeLabel()], [[]])],
              id: "edit"
            },
            bot: false
          },
          socket as SocketServer
        )
      ).rejects.toThrow("cannot be read")
      expect(save).not.toHaveBeenCalled()
      expect(emit).not.toHaveBeenCalled()
    }
  )

  test("a good saved state is loaded, from storage and from Redis", async () => {
    const state = await projectStore.loadState(projectName, taskId)
    state.task.progress.submissions = []
    state.task.config.pageTitle = "edited"
    putSaved(JSON.stringify(state))
    for (let i = 0; i < 2; i += 1) {
      const loaded = await projectStore.loadState(projectName, taskId)
      expect(loaded.task.config.pageTitle).toBe("edited")
    }
  })
})
