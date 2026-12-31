import express, { Application, NextFunction, Request, Response } from "express"

import { Endpoint } from "../const/connection"
import { ServerConfig } from "../types/config"
import Callback from "./controller/callback"
import { correctionGateHandler } from "./correction_gate"
import { Listeners } from "./listeners"
import auth from "./middleware/cognitoAuth"
import { asyncHandler } from "./middleware/asyncHandler"
import errorHandler from "./middleware/errorHandler"
import { multipartFormData as formDataMiddleware } from "./middleware/multipart"
import { getAbsSrcPath, HTML_DIRS } from "./path"

/** Largest body of an /openEditSession request. */
const EDIT_SESSION_BODY_LIMIT = "50mb"

/**
 * The scripts, styles and images of the pages.
 *
 * @param app
 */
function registerStaticFiles(app: Application): void {
  app.use("/img", express.static(getAbsSrcPath("/img")))
  app.use("/css", express.static(getAbsSrcPath("/css")))
  app.use("/js", express.static(getAbsSrcPath("/js")))
  app.use("/favicon.ico", express.static(getAbsSrcPath("/img/favicon.ico")))
}

/**
 * The three calls of an embedded edit session: open, read the lines, close.
 *
 * @param app
 * @param listeners
 * @param authMiddleWare
 */
function registerEditSessionRoutes(
  app: Application,
  listeners: Listeners,
  authMiddleWare: express.RequestHandler
): void {
  app.get(
    Endpoint.EXPORT,
    authMiddleWare,
    asyncHandler(listeners.getExportHandler.bind(listeners))
  )
  app.post(
    Endpoint.OPEN_EDIT_SESSION,
    authMiddleWare,
    express.json({ limit: EDIT_SESSION_BODY_LIMIT }),
    asyncHandler(listeners.openEditSessionHandler.bind(listeners))
  )
  app.post(
    Endpoint.CLOSE_EDIT_SESSION,
    authMiddleWare,
    asyncHandler(listeners.closeEditSessionHandler.bind(listeners))
  )
}

/**
 * The label page on its own, for a server that only serves edit sessions.
 *
 * @param app
 */
function registerLabelPage(app: Application): void {
  app.get(["/label", "/label.html"], (_req, res) => {
    res.sendFile("label.html", { root: getAbsSrcPath(HTML_DIRS[0]) })
  })
}

/**
 * The rest of Scalabel: every page, the served items, and the calls that
 * create, list, read and delete projects.
 *
 * @param config
 * @param app
 * @param listeners
 * @param authMiddleWare
 */
function registerProjectRoutes(
  config: ServerConfig,
  app: Application,
  listeners: Listeners,
  authMiddleWare: express.RequestHandler
): void {
  // The dashboard disables tasks while background annotation correction is
  // pending, but a copied/direct label URL bypasses that button. Gate both
  // static label-page spellings before express.static can serve stale data.
  app.get(["/label", "/label.html"], correctionGateHandler)

  // Set up static handlers for serving html
  // TODO: set up '/' endpoint
  for (const HTMLDir of HTML_DIRS) {
    app.use(express.static(getAbsSrcPath(HTMLDir), { extensions: ["html"] }))
  }

  // Set up static handlers for serving items to label
  app.use("/items", express.static(config.storage.itemDir))

  app.set("views", getAbsSrcPath("html"))
  app.set("view engine", "ejs")

  app.use(Endpoint.CALLBACK, new Callback(config).router)

  // Set up get and post handlers
  app.get(
    Endpoint.GET_PROJECT_NAMES,
    authMiddleWare,
    asyncHandler(listeners.projectNameHandler.bind(listeners))
  )
  app.get(
    Endpoint.TILE_EXPORT,
    authMiddleWare,
    asyncHandler(listeners.getTileDataHandler.bind(listeners))
  )
  app.get(
    Endpoint.STATS,
    authMiddleWare,
    asyncHandler(listeners.statsHandler.bind(listeners))
  )
  app.get(
    Endpoint.DASHBOARD,
    authMiddleWare,
    asyncHandler(listeners.dashboardHandler.bind(listeners))
  )
  app.get(
    Endpoint.GET_TASK_METADATA,
    authMiddleWare,
    asyncHandler(listeners.taskMetaDataHandler.bind(listeners))
  )
  app.get(
    Endpoint.DELETE_PROJECT,
    authMiddleWare,
    asyncHandler(listeners.deleteProjectHandler.bind(listeners))
  )

  app.post(
    Endpoint.POST_PROJECT,
    authMiddleWare,
    formDataMiddleware,
    asyncHandler(listeners.postProjectHandler.bind(listeners))
  )
  app.post(
    Endpoint.POST_PROJECT_INTERNAL,
    authMiddleWare,
    express.json(),
    asyncHandler(listeners.postProjectInternalHandler.bind(listeners))
  )
  app.post(
    Endpoint.POST_TASKS,
    authMiddleWare,
    express.json(),
    asyncHandler(listeners.postTasksHandler.bind(listeners))
  )
}

/**
 * Sets up the http handlers. With `embed.only` on, just what an embedded edit
 * session uses is there; every other address answers 404.
 *
 * @param config
 * @param app
 * @param listeners
 */
export function registerRoutes(
  config: ServerConfig,
  app: Application,
  listeners: Listeners
): void {
  app.use(listeners.loggingHandler)

  const authMiddleWare = config.user.on
    ? auth(config)
    : (_req: Request, _res: Response, next: NextFunction) => next()

  registerStaticFiles(app)
  if (config.embed?.only === true) {
    registerLabelPage(app)
  } else {
    registerProjectRoutes(config, app, listeners, authMiddleWare)
  }
  registerEditSessionRoutes(app, listeners, authMiddleWare)

  // 404 handler for unmatched routes
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ code: "404", data: "Not found" })
  })

  app.use(errorHandler(config))
}
