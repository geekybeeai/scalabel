import "source-map-support/register"

import * as child from "child_process"
import express, { Application } from "express"
import formidable from "formidable"
import { createServer } from "http"
import { Server } from "socket.io"

import { STORAGE_FOLDERS, StorageStructure } from "../const/storage"
import { removeListItems } from "../functional/util"
import { ServerConfig } from "../types/config"
import { BotManager } from "./bot_manager"
import { readConfig } from "./config"
import { startEmbedCleanup } from "./embed_cleanup"
import { Hub } from "./hub"
import { Listeners } from "./listeners"
import Logger from "./logger"
import { getRedisConf } from "./path"
import { ProjectStore } from "./project_store"
import { RedisCache } from "./redis_cache"
import { RedisClient } from "./redis_client"
import { RedisPubSub } from "./redis_pub_sub"
import { keepServingAfterRejections } from "./rejections"
import { registerRoutes } from "./routes"
import { Storage } from "./storage"
import { UserManager } from "./user_manager"
import { makeStorage } from "./util"

declare global {
  // formidable expects a type extension for this.
  // Better to have a more elegant solution.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      fields?: formidable.Fields
      files?: formidable.Files
    }
  }
}

/**
 * Make a publisher or subscriber for redis
 * Subscribers can't take other actions, so separate clients for pub and sub
 *
 * @param config
 */
function makeRedisPubSub(config: ServerConfig): RedisPubSub {
  const client = new RedisClient(config.redis)
  return new RedisPubSub(client)
}

/**
 * Starts a bot manager if config says to
 *
 * @param config
 * @param subscriber
 * @param cacheClient
 */
async function makeBotManager(
  config: ServerConfig,
  subscriber: RedisPubSub,
  cacheClient: RedisClient
): Promise<void> {
  if (config.bot.on) {
    const botManager = new BotManager(config.bot, subscriber, cacheClient)
    await botManager.listen()
  }
}

/**
 * Launch the redis server
 *
 * @param config
 */
async function launchRedisServer(config: ServerConfig): Promise<void> {
  let redisDir = "./"
  if (config.storage.type === "local") {
    redisDir = config.storage.data
  }

  try {
    const redisProc = child.spawn("redis-server", [
      getRedisConf(),
      "--port",
      `${config.redis.port}`,
      "--bind",
      "127.0.0.1",
      "--dir",
      redisDir,
      "--protected-mode",
      "yes"
    ])
    redisProc.stdout.on("data", (data) => {
      process.stdout.write(data)
    })

    redisProc.stderr.on("data", (data) => {
      process.stdout.write(data)
    })

    redisProc.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") {
        Logger.info(
          "redis-server binary not found. " +
            "Please ensure Redis is running externally " +
            "(e.g. via Docker: docker run -d -p 6379:6379 redis, " +
            "or install Memurai for Windows)."
        )
      } else {
        Logger.error(err)
      }
    })
  } catch (err) {
    Logger.info(
      "Failed to launch redis-server. " +
        "Make sure Redis is running externally."
    )
  }
}

/**
 * Start HTTP and socket io servers
 *
 * @param config
 * @param projectStore
 * @param userManager
 * @param publisher
 */
async function startServers(
  config: ServerConfig,
  projectStore: ProjectStore,
  userManager: UserManager,
  publisher: RedisPubSub
): Promise<void> {
  const app: Application = express()
  const httpServer = createServer(app)
  const io = new Server(httpServer, {
    // socket.io by default allows messages no more than 1MB, which is
    // insufficient in some video tracking tasks.
    // https://socket.io/docs/v4/server-options/#maxhttpbuffersize
    maxHttpBufferSize: 1e8
  })

  // Set up http handlers
  registerRoutes(config, app, new Listeners(projectStore, userManager, config))

  // Set up socket.io handler
  const hub = new Hub(config, projectStore, userManager, publisher)
  await hub.listen(io)

  Logger.info(`Starting HTTP server at Port ${config.http.port}`)
  httpServer.listen(config.http.port)
}

/**
 * Check wether there is legacy project folders in storage
 *
 * @param storage
 */
async function checkLegacyProjectFolders(storage: Storage): Promise<void> {
  let folders = await storage.listKeys("", true)
  folders = removeListItems(folders, STORAGE_FOLDERS)
  if (folders.length > 0) {
    const cmd = `cd ${storage.dataDir}; mv ${"".concat(
      ...folders.map((f) => f + " ")
    )} ${StorageStructure.PROJECT}; cd ../..`
    Logger.info(
      `Detected legacy project names [${folders.toString()}] ` +
        `under the scalabel folder. ` +
        `Please move them to the ${StorageStructure.PROJECT}/ folder and ` +
        `relaunch scalabel. You can run command "${cmd}" to move the folders.`
    )
    process.exit(1)
  }
}

/**
 * Main function for backend server
 */
async function main(): Promise<void> {
  keepServingAfterRejections()

  // Initialize config
  const config = await readConfig()

  // Initialize storage
  const storage = await makeStorage(config.storage.type, config.storage.data)

  await checkLegacyProjectFolders(storage)

  // Start the redis server
  await launchRedisServer(config)

  /**
   * Connect to redis server with clients
   * Need separate clients for different roles
   */
  const cacheClient = new RedisClient(config.redis)
  const redisStore = new RedisCache(config.redis, storage, cacheClient)
  const publisher = makeRedisPubSub(config)
  const subscriber = makeRedisPubSub(config)

  // Initialize high level managers
  const projectStore = new ProjectStore(storage, redisStore)
  const userManager = new UserManager(projectStore, config.user.on)
  await userManager.clearUsers()

  await makeBotManager(config, subscriber, cacheClient)

  // Schedule cleanup of abandoned embed_* projects (safety net for the
  // happy-path closeEditSession flow).
  const embedCfg = config.embed ?? {
    only: false,
    cleanupIntervalMinutes: 60,
    sessionTtlMinutes: 1440
  }
  if (embedCfg.only) {
    Logger.info("embed.only is on: serving embedded edit sessions only")
  }
  startEmbedCleanup(
    projectStore,
    embedCfg.cleanupIntervalMinutes,
    embedCfg.sessionTtlMinutes
  )
  Logger.info(
    `embed_cleanup scheduled: interval=${embedCfg.cleanupIntervalMinutes}m ` +
      `ttl=${embedCfg.sessionTtlMinutes}m`
  )

  await startServers(config, projectStore, userManager, publisher)
}

main()
  .then()
  .catch((error: Error) => {
    Logger.error(error)
  })
