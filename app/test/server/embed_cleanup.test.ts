import * as fs from "fs-extra"
import * as path from "path"

import { serverConfig } from "../../src/server/defaults"
import {
  cleanUpEmbedProjects,
  findExpiredEmbedProjects
} from "../../src/server/embed_cleanup"
import { FileStorage } from "../../src/server/file_storage"
import { getTestDir } from "../../src/server/path"
import { ProjectStore } from "../../src/server/project_store"
import { RedisCache } from "../../src/server/redis_cache"
import { RedisClient } from "../../src/server/redis_client"

jest.mock("../../src/server/redis_client")

/**
 * The name of an edit session.
 *
 * @param n which one
 */
function session(n: number): string {
  return `embed_550e8400-e29b-41d4-a716-44665544000${n}`
}

describe("findExpiredEmbedProjects", () => {
  const NOW_MS = 1_700_000_000_000
  const TTL_MIN = 1440 // 24h

  function project(
    name: string,
    lastActivityMsAgo: number
  ): { name: string; lastActivityMs: number } {
    return { name, lastActivityMs: NOW_MS - lastActivityMsAgo }
  }

  test("only edit sessions are considered", () => {
    const projects = [
      project(session(1), 25 * 60 * 60 * 1000),
      project("embed_test", 25 * 60 * 60 * 1000),
      project("real_project_1", 25 * 60 * 60 * 1000),
      project("01_long_beach_batch1", 100 * 24 * 60 * 60 * 1000),
      project(session(2), 23 * 60 * 60 * 1000)
    ]
    const expired = findExpiredEmbedProjects(projects, NOW_MS, TTL_MIN)
    expect(expired).toEqual([session(1)])
  })

  test("empty input returns empty array", () => {
    expect(findExpiredEmbedProjects([], NOW_MS, TTL_MIN)).toEqual([])
  })

  test("nothing expired returns empty array", () => {
    const projects = [project(session(1), 60_000), project("real_proj", 0)]
    expect(findExpiredEmbedProjects(projects, NOW_MS, TTL_MIN)).toEqual([])
  })

  test("a session whose last activity is not known is kept", () => {
    const projects = [{ name: session(1) }]
    const expired = findExpiredEmbedProjects(projects, NOW_MS, TTL_MIN)
    expect(expired).toEqual([])
  })

  test("real-named project with no lastActivityMs is NOT expired", () => {
    const projects = [{ name: "real_project_with_no_activity" }]
    const expired = findExpiredEmbedProjects(projects, NOW_MS, TTL_MIN)
    expect(expired).toEqual([])
  })
})

describe("cleanUpEmbedProjects", () => {
  const TTL_MIN = 60
  const OLD = new Date(Date.now() - 3 * 60 * 60 * 1000)
  let dataDir: string
  let storage: FileStorage
  let projectStore: ProjectStore
  let redisKeys: string[]

  /**
   * A project folder last touched three hours ago.
   *
   * @param name the project
   * @param files its files, with their times
   */
  function makeProject(name: string, files: { [file: string]: Date }): void {
    const dir = path.join(dataDir, "projects", name)
    for (const file of Object.keys(files)) {
      fs.outputFileSync(path.join(dir, file), "{}")
      fs.utimesSync(path.join(dir, file), files[file], files[file])
    }
    fs.utimesSync(dir, OLD, OLD)
  }

  const left = (): string[] =>
    fs.readdirSync(path.join(dataDir, "projects")).sort()

  beforeEach(() => {
    dataDir = getTestDir("embed-cleanup-data")
    storage = new FileStorage(dataDir)
    redisKeys = []
    const client = new RedisClient(serverConfig.redis)
    jest
      .spyOn(client, "getKeysWithPrefix")
      .mockImplementation(async (prefix) =>
        redisKeys.filter((key) => key.startsWith(prefix))
      )
    projectStore = new ProjectStore(
      storage,
      new RedisCache(serverConfig.redis, storage, client)
    )
  })

  afterEach(() => {
    fs.removeSync(dataDir)
  })

  test("a session saved lately stays, whatever its folder's time says", async () => {
    makeProject(session(1), { "project.json": OLD })
    makeProject(session(2), {
      "project.json": OLD,
      "saved/000000/2026-01-01_00-00-00.json": OLD,
      "saved/000000/2026-01-01_02-00-00.json": new Date()
    })
    makeProject(session(3), {
      "project.json": OLD,
      "saved/000000/2026-01-01_00-00-00.json": OLD
    })
    makeProject("embed_test", { "project.json": OLD })
    await cleanUpEmbedProjects(projectStore, TTL_MIN)
    expect(left()).toEqual([session(2), "embed_test"].sort())
  })

  test("a session with edits waiting in Redis stays", async () => {
    makeProject(session(1), { "project.json": OLD })
    makeProject(session(2), { "project.json": OLD })
    const saveDir = path.join("projects", session(1), "saved", "000000")
    redisKeys = [saveDir, `${saveDir}:reminder`]
    await cleanUpEmbedProjects(projectStore, TTL_MIN)
    expect(left()).toEqual([session(1)])
  })

  test("a session whose edits could not be written stays, without a reminder too", async () => {
    makeProject(session(1), { "project.json": OLD })
    makeProject(session(2), { "project.json": OLD })
    const failed = jest
      .spyOn(RedisCache.prototype, "hasFailedWriteback")
      .mockImplementation((prefix) => prefix.includes(session(1)))
    try {
      await cleanUpEmbedProjects(projectStore, TTL_MIN)
      expect(left()).toEqual([session(1)])
    } finally {
      failed.mockRestore()
    }
  })

  test("a session whose time cannot be read stays", async () => {
    makeProject(session(1), { "project.json": OLD })
    const read = jest
      .spyOn(storage, "modifiedTime")
      .mockRejectedValue(new Error("storage away"))
    await cleanUpEmbedProjects(projectStore, TTL_MIN)
    expect(left()).toEqual([session(1)])
    read.mockRestore()
    await cleanUpEmbedProjects(projectStore, TTL_MIN)
    expect(left()).toEqual([])
  })
})
