import { Request, Response } from "express"
import * as fs from "fs-extra"

import { serverConfig } from "../../src/server/defaults"
import { FileStorage } from "../../src/server/file_storage"
import { Listeners } from "../../src/server/listeners"
import { getTestDir } from "../../src/server/path"
import { ProjectStore } from "../../src/server/project_store"
import { RedisCache } from "../../src/server/redis_cache"
import { RedisClient } from "../../src/server/redis_client"
import { UserManager } from "../../src/server/user_manager"

jest.mock("../../src/server/redis_client")

interface TestResponse extends Response {
  /** captured status code */
  statusCode: number
  /** captured response body */
  body: unknown
}

function fakeRes(): TestResponse {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number): TestResponse {
      this.statusCode = code
      return this as unknown as TestResponse
    },
    send(b: unknown): TestResponse {
      this.body = b
      return this as unknown as TestResponse
    },
    json(b: unknown): TestResponse {
      this.body = b
      return this as unknown as TestResponse
    },
    attachment(): TestResponse {
      return this as unknown as TestResponse
    },
    end(b?: unknown): TestResponse {
      if (b !== undefined) {
        this.body = b
      }
      return this as unknown as TestResponse
    }
  }
  return res as unknown as TestResponse
}

describe("embed round-trip", () => {
  let listeners: Listeners
  let projectStore: ProjectStore
  let dataDir: string
  const sessionId = "550e8400-e29b-41d4-a716-446655442222"
  const projectName = `embed_${sessionId}`

  const samplePayload = {
    sessionId,
    annotations: {
      frames: [
        {
          name: "items/foo.png",
          url: "items/foo.png",
          labels: [],
          videoName: "",
          timestamp: 0,
          attributes: {},
          sensor: -1
        }
      ],
      config: {
        categories: [{ name: "lane" }, { name: "edge" }],
        attributes: []
      }
    }
  }

  beforeAll(() => {
    dataDir = getTestDir("embed-roundtrip-data")
    const storage = new FileStorage(dataDir)
    const client = new RedisClient(serverConfig.redis)
    // (Redis holds nothing: the session is read from storage)
    jest.spyOn(client, "get").mockResolvedValue(null)
    jest.spyOn(client, "getKeysWithPrefix").mockResolvedValue([])
    const redisStore = new RedisCache(serverConfig.redis, storage, client)
    projectStore = new ProjectStore(storage, redisStore)
    const userManager = new UserManager(projectStore, false)
    listeners = new Listeners(projectStore, userManager, serverConfig)
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  test("full open → close round-trip", async () => {
    const openRes = fakeRes()
    await listeners.openEditSessionHandler(
      { method: "POST", body: samplePayload, query: {} } as unknown as Request,
      openRes
    )
    expect(openRes.statusCode).toBe(200)

    const labelUrl = (openRes.body as { labelUrl: string }).labelUrl
    expect(labelUrl).toBe(
      `/label?project_name=${encodeURIComponent(projectName)}` +
        `&task_index=0&embedded=1`
    )
    expect(await projectStore.checkProjectName(projectName)).toBe(true)

    // Confirm the project has the expected single item with the image url
    // from the payload.
    const tasks = await projectStore.getTasksInProject(projectName)
    expect(tasks.length).toBe(1)
    expect(tasks[0].items.length).toBe(1)
    expect(Object.values(tasks[0].items[0].urls)[0]).toBe("items/foo.png")

    // Close
    const closeRes = fakeRes()
    await listeners.closeEditSessionHandler(
      { method: "POST", query: { sessionId } } as unknown as Request,
      closeRes
    )
    expect(closeRes.statusCode).toBe(204)
    expect(await projectStore.checkProjectName(projectName)).toBe(false)
  })

  /**
   * Open a session with `payload`, read its export, close it.
   *
   * @param id session id
   * @param annotations the payload's annotations
   */
  async function openExportClose(
    id: string,
    annotations: unknown
  ): Promise<{ taskMpp: unknown; exported: { [key: string]: unknown } }> {
    const openRes = fakeRes()
    await listeners.openEditSessionHandler(
      {
        method: "POST",
        body: { sessionId: id, annotations },
        query: {}
      } as unknown as Request,
      openRes
    )
    expect(openRes.statusCode).toBe(200)
    const name = `embed_${id}`
    const tasks = await projectStore.getTasksInProject(name)
    const exportRes = fakeRes()
    await listeners.getExportHandler(
      { method: "GET", query: { project_name: name } } as unknown as Request,
      exportRes
    )
    const exported = JSON.parse(
      (exportRes.body as Buffer).toString("utf8")
    ) as { [key: string]: unknown }
    await listeners.closeEditSessionHandler(
      { method: "POST", query: { sessionId: id } } as unknown as Request,
      fakeRes()
    )
    return { taskMpp: tasks[0].config.metresPerPx, exported }
  }

  test("the image scale comes in with the lines and goes back out with the export", async () => {
    const mpp = 0.05885644145973356
    const { taskMpp, exported } = await openExportClose(
      "550e8400-e29b-41d4-a716-446655443333",
      { ...samplePayload.annotations, info: { metres_per_px: mpp } }
    )
    expect(taskMpp).toBe(mpp)
    expect(exported.info).toEqual({ metres_per_px: mpp })
    // frames and config first, as before; info only added after them
    expect(Object.keys(exported)).toEqual(["frames", "config", "info"])
  })

  test("a name beyond Latin-1 comes back out of the export as it went in", async () => {
    const info = { metres_per_px: 0.06, street: "Avenida São João 街 ✓" }
    const { exported } = await openExportClose(
      "550e8400-e29b-41d4-a716-446655445555",
      { ...samplePayload.annotations, info }
    )
    expect(exported.info).toEqual(info)
  })

  test("no usable scale in, no feet (never a guessed scale); info back as it came", async () => {
    for (const [i, info] of [
      undefined,
      {},
      { metres_per_px: "0.06" },
      { metres_per_px: 0 },
      { metres_per_px: -1 },
      { metres_per_px: 150, zoom: 20 }
    ].entries()) {
      const annotations =
        info === undefined
          ? samplePayload.annotations
          : { ...samplePayload.annotations, info }
      const { taskMpp, exported } = await openExportClose(
        `550e8400-e29b-41d4-a716-44665544440${i}`,
        annotations
      )
      expect(taskMpp).toBeUndefined()
      if (info === undefined) {
        expect(Object.keys(exported)).toEqual(["frames", "config"])
      } else {
        expect(exported.info).toEqual(info)
      }
    }
  })

  test("every info key goes back out unchanged (review of #10)", async () => {
    const info = {
      metres_per_px: 0.0588,
      lat: 37.95,
      zoom: 20,
      source: { kind: "satellite" }
    }
    const { taskMpp, exported } = await openExportClose(
      "550e8400-e29b-41d4-a716-446655444444",
      { ...samplePayload.annotations, info }
    )
    expect(taskMpp).toBe(0.0588)
    expect(exported.info).toEqual(info)
  })
})
