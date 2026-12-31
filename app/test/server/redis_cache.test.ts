import * as fs from "fs-extra"
import _ from "lodash"

import { index2str } from "../../src/common/util"
import { FileStorage } from "../../src/server/file_storage"
import Logger from "../../src/server/logger"
import {
  getFileKey,
  getRedisMetaKey,
  getRedisReminderKey,
  getTestDir
} from "../../src/server/path"
import { RedisCache } from "../../src/server/redis_cache"
import { RedisClient } from "../../src/server/redis_client"
import { ServerConfig } from "../../src/types/config"
import { StateMetadata } from "../../src/types/project"
import { sleep } from "../project/util"
import { getTestConfig } from "./util/util"

let defaultStore: RedisCache
let storage: FileStorage
let dataDir: string
let config: ServerConfig
let client: RedisClient
let numWrites: number

beforeAll(async () => {
  config = getTestConfig()
  dataDir = getTestDir("test-data-redis")
  storage = new FileStorage(dataDir)
  client = new RedisClient(config.redis)
  defaultStore = new RedisCache(config.redis, storage, client)
  // NumWrites used as a counter across all tests that spawn files
  numWrites = 0
})

afterAll(async () => {
  fs.removeSync(dataDir)
  await client.close()
})

describe("Test redis cache", () => {
  test("Set and get and delete", async () => {
    const keys = _.range(5).map((v) => `test${v}`)
    const values = _.range(5).map((v) => `value${v}`)

    for (let i = 0; i < 5; i++) {
      await defaultStore.set(keys[i], values[i])
      const value = await defaultStore.get(keys[i])
      expect(value).toBe(values[i])
    }

    // This also cleans up for the other tests
    for (let i = 0; i < 5; i++) {
      await defaultStore.del(keys[i])
      const value = await defaultStore.get(keys[i])
      expect(value).toBe(null)
    }
  })

  test("Writes back on timeout", async () => {
    const timeoutConfig = _.clone(config)
    timeoutConfig.redis.writebackTime = 0.2
    const store = new RedisCache(timeoutConfig.redis, storage, client)

    const key = "testKey1"
    await store.set(key, "testvalue")

    await checkFileCount()
    await sleep(1000)
    await checkFileWritten()
  })

  test("Writes back after action limit with 1 action at a time", async () => {
    const actionConfig = _.clone(config)
    actionConfig.redis.writebackCount = 5
    const store = new RedisCache(actionConfig.redis, storage, client)

    const key = "testKey2"
    for (let i = 0; i < 4; i++) {
      await store.set(key, `value${i}`)
      // Make sure no new files are created yet
      await checkFileCount()
    }
    await store.set(key, "value4")
    await checkFileWritten()
  })

  test("Writes back after action limit with multi action packet", async () => {
    const actionConfig = _.clone(config)
    actionConfig.redis.writebackCount = 5
    const store = new RedisCache(actionConfig.redis, storage, client)
    await checkFileCount()
    for (let i = 0; i < 5; i += 1) {
      await store.set("key", "value")
    }
    await checkFileWritten()
  })

  test("Set atomic executes all ops", async () => {
    const keys = _.range(5).map((v) => `test${v}`)
    const values = _.range(5).map((v) => `value${v}`)

    await defaultStore.setMulti(keys, values)

    for (let i = 0; i < 5; i++) {
      const value = await defaultStore.get(keys[i])
      expect(value).toBe(values[i])
    }
  })

  test("Metadata is saved correctly", async () => {
    const keys = _.range(5).map((v) => `test${v}`)
    const values = _.range(5).map((v) => `value${v}`)
    const metadata = _.range(5).map((v) => makeMetadata(v))
    for (let i = 0; i < 5; i++) {
      await defaultStore.set(keys[i], values[i])
      const metakey = getRedisMetaKey(keys[i])
      await defaultStore.set(metakey, metadata[i])
      const metavalue = await defaultStore.get(metakey)
      expect(metavalue).toBe(metadata[i])
    }
  })

  test("Check storage if key is not in redis store", async () => {
    const keys = _.range(5).map((v) => `testGet${v}`)
    const values = _.range(5).map((v) => `value${v}`)

    for (let i = 0; i < 5; i++) {
      await defaultStore.set(keys[i], values[i])
      const fileKey = getFileKey(keys[i])
      await storage.save(fileKey, values[i])
      await defaultStore.del(keys[i])
    }
    for (let i = 0; i < 5; i++) {
      const value = await defaultStore.get(keys[i])
      expect(value).toBe(values[i])
    }

    // This also cleans up for the other tests
    for (let i = 0; i < 5; i++) {
      await defaultStore.del(keys[i])
    }
  })
})

describe("a value that cannot be written to storage", () => {
  const failDir = getTestDir("test-data-redis-fail")
  let store: RedisCache
  let failing: FileStorage
  let logged: jest.SpyInstance

  beforeEach(() => {
    failing = new FileStorage(failDir)
    store = new RedisCache(
      { ...config.redis, writebackTime: 0.5, writebackCount: 0 },
      failing,
      client
    )
    logged = jest.spyOn(Logger, "error").mockImplementation(() => undefined)
  })

  afterEach(() => {
    logged.mockRestore()
    fs.removeSync(failDir)
  })

  test("is written later, and counts as waiting until then", async () => {
    const write = failing.save.bind(failing)
    let tries = 0
    const failed = new Promise<void>((resolve) => {
      jest.spyOn(failing, "save").mockImplementation(async (key, value) => {
        // (reminders of the other tests go off here too)
        if (key.startsWith("failKey") && ++tries === 1) {
          resolve()
          throw new Error("disk full")
        }
        await write(key, value)
      })
    })
    await store.set("failKey", "the last edits")
    await failed
    await sleep(100)
    expect(
      logged.mock.calls.map(([error]) => (error as Error).message)
    ).toEqual(["Failed to write back failKey: disk full"])
    expect(await client.get(getRedisReminderKey("failKey"))).toBe("0")
    expect(await failing.listKeys("failKey")).toEqual([])

    await sleep(1000)
    const [saved] = await failing.listKeys("failKey")
    expect(await failing.load(saved)).toBe("the last edits")
    expect(tries).toBe(2)
    expect(await client.get(getRedisReminderKey("failKey"))).toBe(null)
  })

  test("leaves no half-written file behind", async () => {
    await failing.save("halfKey/1", "whole")
    const write = jest
      .spyOn(failing, "save")
      .mockImplementationOnce(async (key) => {
        fs.writeFileSync(failing.fullFile(key), "ha")
        throw new Error("disk full")
      })
    await expect(store.writeback("halfKey", "half")).rejects.toThrow(
      "disk full"
    )
    write.mockRestore()
    expect(await failing.listKeys("halfKey")).toEqual(["halfKey/1"])
  })
})

/** Check that expected number of files exist */
async function checkFileCount(): Promise<void> {
  const savedKeys = await storage.listKeys("")
  expect(savedKeys.length).toBe(numWrites)
}

/** Check that expected number of files have been written */
async function checkFileWritten(): Promise<void> {
  numWrites += 1
  await checkFileCount()
}

/**
 * Makes some dummy metadata
 *
 * @param taskIndex
 */
function makeMetadata(taskIndex: number): string {
  const metadata: StateMetadata = {
    projectName: "project",
    taskId: index2str(taskIndex),
    actionIds: {}
  }
  return JSON.stringify(metadata)
}
