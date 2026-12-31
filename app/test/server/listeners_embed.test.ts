import express, { Request, Response } from "express"
import * as fs from "fs-extra"
import * as path from "path"
import request from "supertest"

import { serverConfig } from "../../src/server/defaults"
import { FileStorage } from "../../src/server/file_storage"
import { Listeners } from "../../src/server/listeners"
import * as serverPath from "../../src/server/path"
import { getTestDir } from "../../src/server/path"
import { ProjectStore } from "../../src/server/project_store"
import { RedisCache } from "../../src/server/redis_cache"
import { RedisClient } from "../../src/server/redis_client"
import { registerRoutes } from "../../src/server/routes"
import { UserManager } from "../../src/server/user_manager"
import { ServerConfig } from "../../src/types/config"

jest.mock("../../src/server/redis_client")

// The corrector spawns the compiled worker bundle, which unit tests must not
// depend on. Stand in with a merge of the first two labels, so the handler's
// use of the result is observable.
const correctAnnotationsMock = jest.fn(
  async (items: Array<{ labels?: unknown[] }>) =>
    items.map((item) => {
      const labels = item.labels ?? []
      return labels.length >= 2
        ? { ...item, labels: [labels[0], ...labels.slice(2)] }
        : item
    })
)
jest.mock("../../src/server/annotation_fix", () => ({
  correctAnnotations: async (items: Array<{ labels?: unknown[] }>) =>
    await correctAnnotationsMock(items)
}))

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
    end(): TestResponse {
      return this as unknown as TestResponse
    }
  }
  return res as unknown as TestResponse
}

function fakeReq(body: unknown): Request {
  return { method: "POST", body, query: {} } as unknown as Request
}

function makeListeners(
  dataDir: string,
  config: ServerConfig = serverConfig
): {
  listeners: Listeners
  projectStore: ProjectStore
} {
  const storage = new FileStorage(dataDir)
  const client = new RedisClient(serverConfig.redis)
  jest.spyOn(client, "get").mockResolvedValue(null)
  jest.spyOn(client, "getKeysWithPrefix").mockResolvedValue([])
  const redisStore = new RedisCache(serverConfig.redis, storage, client)
  const projectStore = new ProjectStore(storage, redisStore)
  const userManager = new UserManager(projectStore, false)
  const listeners = new Listeners(projectStore, userManager, config)
  return { listeners, projectStore }
}

describe("openEditSessionHandler validation", () => {
  let listeners: Listeners
  let dataDir: string

  beforeAll(() => {
    dataDir = getTestDir("embed-validation-data")
    listeners = makeListeners(dataDir).listeners
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  test("rejects missing sessionId with 400", async () => {
    const req = fakeReq({
      annotations: { frames: [], config: { categories: [] } }
    })
    const res = fakeRes()
    await listeners.openEditSessionHandler(req, res)
    expect(res.statusCode).toBe(400)
  })

  test("rejects malformed UUID with 400", async () => {
    const req = fakeReq({ sessionId: "not-a-uuid", annotations: {} })
    const res = fakeRes()
    await listeners.openEditSessionHandler(req, res)
    expect(res.statusCode).toBe(400)
  })

  test("rejects payload missing frames[0].url with 400", async () => {
    const req = fakeReq({
      sessionId: "550e8400-e29b-41d4-a716-446655440000",
      annotations: {
        frames: [
          {
            name: "x",
            labels: [],
            videoName: "",
            timestamp: 0,
            attributes: {},
            sensor: -1
          }
        ],
        config: { categories: [{ name: "lane" }], attributes: [] }
      }
    })
    const res = fakeRes()
    await listeners.openEditSessionHandler(req, res)
    expect(res.statusCode).toBe(400)
  })

  test("rejects payload with empty categories with 400", async () => {
    const req = fakeReq({
      sessionId: "550e8400-e29b-41d4-a716-446655440000",
      annotations: {
        frames: [
          {
            name: "x",
            url: "x.png",
            labels: [],
            videoName: "",
            timestamp: 0,
            attributes: {},
            sensor: -1
          }
        ],
        config: { categories: [], attributes: [] }
      }
    })
    const res = fakeRes()
    await listeners.openEditSessionHandler(req, res)
    expect(res.statusCode).toBe(400)
  })

  test("rejects more than one frame with 400", async () => {
    const req = fakeReq({
      sessionId: "550e8400-e29b-41d4-a716-446655440002",
      annotations: {
        frames: [
          {
            name: "a.png",
            url: "a.png",
            labels: [],
            videoName: "",
            timestamp: 0,
            attributes: {},
            sensor: -1
          },
          {
            name: "b.png",
            url: "b.png",
            labels: [],
            videoName: "",
            timestamp: 0,
            attributes: {},
            sensor: -1
          }
        ],
        config: { categories: [{ name: "lane" }], attributes: [] }
      }
    })
    const res = fakeRes()
    await listeners.openEditSessionHandler(req, res)
    expect(res.statusCode).toBe(400)
  })
})

describe("openEditSessionHandler creates the project", () => {
  let listeners: Listeners
  let projectStore: ProjectStore
  let dataDir: string

  beforeAll(() => {
    dataDir = getTestDir("embed-create-data")
    const made = makeListeners(dataDir)
    listeners = made.listeners
    projectStore = made.projectStore
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  test("creates an embed_<sessionId> project from valid payload", async () => {
    const sessionId = "550e8400-e29b-41d4-a716-446655440000"
    const req = fakeReq({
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
    })
    const res = fakeRes()
    await listeners.openEditSessionHandler(req, res)

    expect(res.statusCode).toBe(200)
    expect((res.body as { labelUrl: string }).labelUrl).toContain(
      `embed_${sessionId}`
    )
    expect((res.body as { labelUrl: string }).labelUrl).toContain("embedded=1")
    expect(await projectStore.checkProjectName(`embed_${sessionId}`)).toBe(
      true
    )
    const state = await projectStore.loadState(`embed_${sessionId}`, "000000")
    expect(state.task.config.categories).toEqual(["lane", "edge"])
  })

  test("loads older basemap sessions with the manual line categories", async () => {
    const sessionId = "550e8400-e29b-41d4-a716-446655440014"
    const original = [
      "center_turn_lane",
      "continuous_white_line",
      "curb_road_edge",
      "dashed_white_line",
      "double_yellow_line",
      "without_curb_road_edge",
      "cat_track_line"
    ]
    const res = fakeRes()
    await listeners.openEditSessionHandler(
      fakeReq({
        sessionId,
        annotations: {
          frames: [{ name: "x.png", url: "x.png", labels: [] }],
          config: { categories: original.map((name) => ({ name })) }
        }
      }),
      res
    )
    expect(res.statusCode).toBe(200)

    const projectName = `embed_${sessionId}`
    const task = await projectStore.loadTask(projectName, "000000")
    const expected = [
      ...original,
      "bike_lane_line",
      "elephant_track_line",
      "freeway_lane_line"
    ]
    expect(task.config.categories).toEqual(expected)
    expect(task.config.treeCategories.map(({ name }) => name)).toEqual(expected)

    task.config.categories = original
    task.config.treeCategories = original.map((name) => ({ name }))
    await projectStore.saveTasks([task])

    const { config } = (await projectStore.loadState(projectName, "000000")).task
    expect(config.categories).toEqual(expected)
    expect(config.treeCategories.map(({ name }) => name)).toEqual(expected)
  })

  test("returns 409 on duplicate sessionId", async () => {
    const sessionId = "550e8400-e29b-41d4-a716-446655440001"
    const body = {
      sessionId,
      annotations: {
        frames: [
          {
            name: "x.png",
            url: "x.png",
            labels: [],
            videoName: "",
            timestamp: 0,
            attributes: {},
            sensor: -1
          }
        ],
        config: { categories: [{ name: "lane" }], attributes: [] }
      }
    }
    const res1 = fakeRes()
    await listeners.openEditSessionHandler(fakeReq(body), res1)
    expect(res1.statusCode).toBe(200)

    const res2 = fakeRes()
    await listeners.openEditSessionHandler(fakeReq(body), res2)
    expect(res2.statusCode).toBe(409)
  })

  test("rejects a non-boolean autoCorrect with 400", async () => {
    const res = fakeRes()
    await listeners.openEditSessionHandler(
      fakeReq({
        sessionId: "550e8400-e29b-41d4-a716-446655440002",
        autoCorrect: "yes",
        annotations: {
          frames: [{ name: "x.png", url: "x.png", labels: [] }],
          config: { categories: [{ name: "lane" }], attributes: [] }
        }
      }),
      res
    )
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain("autoCorrect")
  })

  test("autoCorrect: true corrects the frames before the session opens", async () => {
    const line = (id: string, x0: number, x1: number): unknown => ({
      id,
      category: "lane",
      attributes: {},
      manualShape: true,
      box2d: null,
      box3d: null,
      poly2d: [
        {
          vertices: [
            [x0, 0],
            [x1, 0]
          ],
          types: "LL",
          closed: false
        }
      ]
    })
    const frame = {
      name: "x.png",
      url: "x.png",
      labels: [line("a", 0, 100), line("b", 104, 200)],
      videoName: "",
      timestamp: 0,
      attributes: {},
      sensor: -1
    }
    const config = { categories: [{ name: "lane" }], attributes: [] }
    correctAnnotationsMock.mockClear()

    const offRes = fakeRes()
    await listeners.openEditSessionHandler(
      fakeReq({
        sessionId: "550e8400-e29b-41d4-a716-446655440003",
        annotations: { frames: [frame], config }
      }),
      offRes
    )
    expect(offRes.statusCode).toBe(200)
    expect(correctAnnotationsMock).not.toHaveBeenCalled()

    const onRes = fakeRes()
    await listeners.openEditSessionHandler(
      fakeReq({
        sessionId: "550e8400-e29b-41d4-a716-446655440004",
        autoCorrect: true,
        annotations: { frames: [frame], config }
      }),
      onRes
    )
    expect(onRes.statusCode).toBe(200)
    expect(correctAnnotationsMock).toHaveBeenCalledTimes(1)

    // The session's task was built from the corrector's output (one merged
    // label), not from the two original lines. Read the task file directly:
    // loadState goes through the automocked Redis client, which returns
    // nothing useful here.
    const task = fs.readJsonSync(
      path.join(
        dataDir,
        "projects",
        "embed_550e8400-e29b-41d4-a716-446655440004",
        "tasks",
        "000000.json"
      )
    ) as { items: Array<{ labels: Record<string, unknown> }> }
    expect(Object.keys(task.items[0].labels)).toHaveLength(1)
  })
})

describe("closeEditSessionHandler", () => {
  let listeners: Listeners
  let projectStore: ProjectStore
  let dataDir: string

  beforeAll(() => {
    dataDir = getTestDir("embed-close-data")
    const made = makeListeners(dataDir)
    listeners = made.listeners
    projectStore = made.projectStore
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  test("returns 400 for malformed sessionId", async () => {
    const req = {
      method: "POST",
      query: { sessionId: "nope" }
    } as unknown as Request
    const res = fakeRes()
    await listeners.closeEditSessionHandler(req, res)
    expect(res.statusCode).toBe(400)
  })

  test("returns 404 when project does not exist", async () => {
    const req = {
      method: "POST",
      query: { sessionId: "550e8400-e29b-41d4-a716-446655440099" }
    } as unknown as Request
    const res = fakeRes()
    await listeners.closeEditSessionHandler(req, res)
    expect(res.statusCode).toBe(404)
  })

  test("deletes the embed_<sessionId> project on success", async () => {
    const sessionId = "550e8400-e29b-41d4-a716-446655440010"
    const openReq = fakeReq({
      sessionId,
      annotations: {
        frames: [
          {
            name: "x.png",
            url: "x.png",
            labels: [],
            videoName: "",
            timestamp: 0,
            attributes: {},
            sensor: -1
          }
        ],
        config: { categories: [{ name: "lane" }], attributes: [] }
      }
    })
    await listeners.openEditSessionHandler(openReq, fakeRes())
    expect(await projectStore.checkProjectName(`embed_${sessionId}`)).toBe(
      true
    )

    const closeReq = {
      method: "POST",
      query: { sessionId }
    } as unknown as Request
    const res = fakeRes()
    await listeners.closeEditSessionHandler(closeReq, res)
    expect(res.statusCode).toBe(204)
    expect(await projectStore.checkProjectName(`embed_${sessionId}`)).toBe(
      false
    )
  })

  test("is idempotent: 404 on second close", async () => {
    const sessionId = "550e8400-e29b-41d4-a716-446655440011"
    await listeners.openEditSessionHandler(
      fakeReq({
        sessionId,
        annotations: {
          frames: [
            {
              name: "x.png",
              url: "x.png",
              labels: [],
              videoName: "",
              timestamp: 0,
              attributes: {},
              sensor: -1
            }
          ],
          config: { categories: [{ name: "lane" }], attributes: [] }
        }
      }),
      fakeRes()
    )
    await listeners.closeEditSessionHandler(
      { method: "POST", query: { sessionId } } as unknown as Request,
      fakeRes()
    )

    const res = fakeRes()
    await listeners.closeEditSessionHandler(
      { method: "POST", query: { sessionId } } as unknown as Request,
      res
    )
    expect(res.statusCode).toBe(404)
  })
})

/**
 * An app with the server's own routes, as `main.ts` makes it.
 *
 * @param dataDir the storage folder; its items folder holds the served items
 * @param only the `embed.only` setting
 */
function makeApp(dataDir: string, only: boolean): express.Application {
  const itemDir = path.join(dataDir, "items")
  const config: ServerConfig = {
    ...serverConfig,
    storage: { ...serverConfig.storage, data: dataDir, itemDir },
    embed: { only, cleanupIntervalMinutes: 60, sessionTtlMinutes: 1440 }
  }
  const app = express()
  registerRoutes(config, app, makeListeners(dataDir, config).listeners)
  return app
}

describe("which routes the server has", () => {
  const sessionId = "550e8400-e29b-41d4-a716-446655440020"
  const otherProject = "annotators"
  let dataDir: string
  let embedApp: express.Application
  let fullApp: express.Application

  beforeAll(() => {
    dataDir = getTestDir("embed-routes-data")
    fs.outputFileSync(path.join(dataDir, "items", "a.txt"), "item")
    embedApp = makeApp(dataDir, true)
    fullApp = makeApp(dataDir, false)
  })

  beforeEach(() => {
    fs.outputFileSync(
      path.join(dataDir, "projects", otherProject, "project.json"),
      "{}"
    )
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  const otherIsThere = (): boolean =>
    fs.existsSync(path.join(dataDir, "projects", otherProject, "project.json"))

  test.each([
    "/",
    "/index.html",
    "/admin",
    "/create",
    "/dashboard",
    "/vendor",
    "/worker",
    "/items/a.txt",
    "/callback",
    "/getProjectNames",
    `/deleteProject?project_name=${otherProject}`,
    `/getTileData?project_name=${otherProject}`,
    `/stats?name=${otherProject}`,
    `/getDashboardContents?name=${otherProject}`,
    `/getTaskMetaData?project_name=${otherProject}&task_id=000000`
  ])("embed.only: GET %s is 404", async (url) => {
    const response = await request(embedApp).get(url)
    expect(response.status).toBe(404)
    expect(response.body).toEqual({ code: "404", data: "Not found" })
    expect(otherIsThere()).toBe(true)
  })

  test.each([
    "/getTaskMetaData?project_name=unknown&task_id=000000",
    "/getExport?project_name=unknown"
  ])("GET %s of an unknown project is answered", async (url) => {
    const response = await request(fullApp).get(url)
    expect(response.status).toBeGreaterThanOrEqual(404)
    const next = await request(fullApp).get("/getProjectNames")
    expect(next.status).toBe(200)
  })

  test.each(["/postProject", "/postProjectInternal", "/postTasks"])(
    "embed.only: POST %s is 404",
    async (url) => {
      const response = await request(embedApp).post(url).send({})
      expect(response.status).toBe(404)
    }
  )

  test("embed.only: a session opens, exports and closes", async () => {
    const name = `embed_${sessionId}`
    const opened = await request(embedApp)
      .post("/openEditSession")
      .send({
        sessionId,
        annotations: {
          frames: [{ name: "x.png", url: "x.png", labels: [] }],
          config: { categories: [{ name: "lane" }], attributes: [] }
        }
      })
    expect(opened.status).toBe(200)
    expect(opened.body.labelUrl).toBe(
      `/label?project_name=${name}&task_index=0&embedded=1`
    )

    const exported = await request(embedApp).get(
      `/getExport?project_name=${name}`
    )
    expect(exported.status).toBe(200)
    const lines = exported.body as { frames: Array<{ url: string }> }
    expect(lines.frames.map(({ url }) => url)).toEqual(["x.png"])

    const closed = await request(embedApp).post(
      `/closeEditSession?sessionId=${sessionId}`
    )
    expect(closed.status).toBe(204)
    expect(fs.existsSync(path.join(dataDir, "projects", name))).toBe(false)
    expect(otherIsThere()).toBe(true)
  })

  test.each([
    `?project_name=${otherProject}`,
    "?project_name=",
    "",
    "?project_name=embed_",
    "?project_name=embed_x",
    `?project_name=embed_${sessionId}/../${otherProject}`,
    `?project_name=..`,
    `?project_name=embed_${sessionId}&project_name=embed_${sessionId}`
  ])("embed.only: refuses /getExport%s, storage untouched", async (query) => {
    const read = jest.spyOn(ProjectStore.prototype, "getTasksInProject")
    try {
      const response = await request(embedApp).get(`/getExport${query}`)
      expect(response.status).toBe(400)
      expect(read).not.toHaveBeenCalled()
    } finally {
      read.mockRestore()
    }
  })

  test.each(["", ".", "..", "../..", "a/b", "../projects", "a\\b", "..\\.."])(
    "/deleteProject refuses the name %j with 400 in every mode",
    async (name) => {
      const response = await request(fullApp).get(
        `/deleteProject?project_name=${encodeURIComponent(name)}`
      )
      expect(response.status).toBe(400)
      expect(otherIsThere()).toBe(true)
      await expect(
        makeListeners(dataDir).projectStore.deleteProject(name)
      ).rejects.toThrow("Delete failed")
      expect(otherIsThere()).toBe(true)
    }
  )

  test("/deleteProject without a name is refused", async () => {
    const response = await request(fullApp).get("/deleteProject")
    expect(response.status).toBe(400)
    expect(otherIsThere()).toBe(true)
  })

  test("without embed.only the project routes are there as before", async () => {
    const names = await request(fullApp).get("/getProjectNames")
    expect(names.status).toBe(200)
    expect(JSON.parse(names.text)).toContain(otherProject)
    expect((await request(fullApp).get("/items/a.txt")).text).toBe("item")
    const deleted = await request(fullApp).get(
      `/deleteProject?project_name=${otherProject}`
    )
    expect(deleted.status).toBe(200)
    expect(otherIsThere()).toBe(false)
  })
})

describe("names and exports", () => {
  const sessionId = "550e8400-e29b-41d4-a716-446655440030"
  const otherProject = "annotators"
  let dataDir: string
  let embedApp: express.Application
  let fullApp: express.Application

  beforeAll(() => {
    dataDir = getTestDir("embed-names-data")
    embedApp = makeApp(dataDir, true)
    fullApp = makeApp(dataDir, false)
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  test("the export of a closed or unknown session is 404, not an empty one", async () => {
    const query = `?project_name=embed_${sessionId}`
    for (const app of [embedApp, fullApp]) {
      const response = await request(app).get(`/getExport${query}`)
      expect(response.status).toBe(404)
      expect(response.text).not.toContain("frames")
    }
  })

  test("an export that fails is 500, not a session without lines", async () => {
    const id = "550e8400-e29b-41d4-a716-446655440021"
    await request(embedApp)
      .post("/openEditSession")
      .send({
        sessionId: id,
        annotations: {
          frames: [{ name: "x.png", url: "x.png", labels: [] }],
          config: { categories: [{ name: "lane" }], attributes: [] }
        }
      })
    for (const method of ["getTasksInProject", "loadState"] as const) {
      const broken = jest
        .spyOn(ProjectStore.prototype, method)
        .mockRejectedValue(new Error("storage away"))
      try {
        const response = await request(embedApp).get(
          `/getExport?project_name=embed_${id}`
        )
        expect(response.status).toBe(500)
        expect(response.text).not.toContain("frames")
      } finally {
        broken.mockRestore()
      }
    }
  })

  test.each([
    "/getExport?project_name=",
    "/getTileData?project_name=",
    "/stats?name=",
    "/getDashboardContents?name=",
    "/getTaskMetaData?task_id=000000&project_name="
  ])("%s refuses a name with a path in it, in every mode", async (url) => {
    const has = jest.spyOn(FileStorage.prototype, "hasKey")
    const list = jest.spyOn(FileStorage.prototype, "listKeys")
    try {
      for (const name of ["../../other/projects/x", "..", "a/b", ""]) {
        const response = await request(fullApp).get(
          url + encodeURIComponent(name)
        )
        expect(response.status).toBe(400)
      }
      expect(has).not.toHaveBeenCalled()
      expect(list).not.toHaveBeenCalled()
    } finally {
      has.mockRestore()
      list.mockRestore()
    }
  })

  test("/getTaskMetaData refuses a task id with a path in it", async () => {
    const response = await request(fullApp).get(
      `/getTaskMetaData?project_name=${otherProject}&task_id=../../x`
    )
    expect(response.status).toBe(400)
  })

  test("deleting a project leaves the unsaved edits of one with a longer name", async () => {
    const client = RedisClient.prototype
    const made = makeListeners(dataDir)
    const asked = jest.spyOn(RedisCache.prototype, "getKeysWithPrefix")
    const del = jest.spyOn(client, "del")
    const keys = ["road", "road2"].map((name) =>
      path.join("projects", name, "saved", "000000")
    )
    asked.mockImplementation(async (prefix) =>
      keys.filter((key) => key.startsWith(prefix))
    )
    try {
      await made.projectStore.deleteProject("road")
      expect(del.mock.calls.map(([key]) => key)).toEqual([keys[0]])
    } finally {
      asked.mockRestore()
      del.mockRestore()
    }
  })
})

describe("an error of a request", () => {
  const id = "550e8400-e29b-41d4-a716-446655440022"
  let dataDir: string
  let app: express.Application

  beforeAll(() => {
    dataDir = getTestDir("error-text-data")
    app = makeApp(dataDir, false)
  })

  afterAll(() => {
    fs.removeSync(dataDir)
  })

  const open = async (): Promise<request.Response> =>
    await request(app)
      .post("/openEditSession")
      .send({
        sessionId: id,
        annotations: {
          frames: [{ name: "x.png", url: "x.png", labels: [] }],
          config: { categories: [{ name: "lane" }], attributes: [] }
        }
      })
  const close = async (): Promise<request.Response> =>
    await request(app).post(`/closeEditSession?sessionId=${id}`)
  const stats = async (): Promise<request.Response> =>
    await request(app).get(`/stats?name=embed_${id}`)
  const dashboard = async (): Promise<request.Response> =>
    await request(app).get(`/getDashboardContents?name=embed_${id}`)

  test("is 500 without its text, which can hold the server's paths", async () => {
    const steps = [
      ["saveProject", open, 200],
      ["loadTaskStates", stats, 200],
      ["loadProjectInfo", dashboard, 200],
      ["deleteProject", close, 204]
    ] as const
    for (const [method, ask, answered] of steps) {
      const broken = jest
        .spyOn(ProjectStore.prototype, method)
        .mockRejectedValue(new Error("ENOENT: /srv/data/projects"))
      try {
        const response = await ask()
        expect(response.status).toBe(500)
        expect(response.text).toBe("Something went wrong")
      } finally {
        broken.mockRestore()
      }
      expect((await ask()).status).toBe(answered)
    }
    // (the project is gone now, and its file's path is not said)
    const response = await dashboard()
    expect(response.status).toBe(500)
    expect(response.text).toBe("Something went wrong")
  })
})

describe("the label page of a server with embed.only", () => {
  test("is served at the address openEditSession gives", async () => {
    const root = path.resolve(getTestDir("embed-label-page"))
    fs.outputFileSync(path.join(root, "html", "label.html"), "label page")
    const spy = jest
      .spyOn(serverPath, "getAbsSrcPath")
      .mockImplementation((relative) => path.join(root, "dist", relative))
    try {
      const config: ServerConfig = {
        ...serverConfig,
        embed: { only: true, cleanupIntervalMinutes: 60, sessionTtlMinutes: 60 }
      }
      const app = express()
      registerRoutes(config, app, makeListeners(root, config).listeners)
      const page = await request(app).get("/label?project_name=x&embedded=1")
      expect(page.status).toBe(200)
      expect(page.text).toBe("label page")
    } finally {
      spy.mockRestore()
      fs.removeSync(root)
    }
  })
})
