import axios from "axios"
import { NextFunction, Request, Response } from "express"
import * as fs from "fs-extra"
import { File } from "formidable"
import * as path from "path"
import { filterXSS } from "xss"

import { DashboardContents, TaskOptions } from "../components/dashboard"
import { getSubmissionTime } from "../components/util"
import { FormField } from "../const/project"
import { DatasetExport, DatasetInfoExport, ItemExport } from "../types/export"
import { Project } from "../types/project"
import { correctAnnotations } from "./annotation_fix"
import { getProjectStatuses } from "./correction_status"
import {
  correctProjectInBackground,
  splitIntoTaskChunks
} from "./correction_worker"
import {
  createProject,
  createTasks,
  parseFiles,
  parseSingleFile,
  parseForm,
  readConfig,
  filterIntersectedPolygonsInProject
} from "./create_project"
// parseSingleFile is retained in the import for backward compatibility but
// no longer used by openEditSessionHandler (which builds FormFileData
// directly from the in-memory request payload).
import { convertStateToExport } from "./export"
import { FileStorage } from "./file_storage"
import Logger from "./logger"
import { toError } from "./middleware/asyncHandler"
import {
  isEmbedProjectName,
  isSingleFolderName,
  isTaskId,
  UUID_RE
} from "./names"
import { getExportName, now } from "./path"
import { artifactMetresPerPx } from "../common/measure_scale"
import { ProjectStore } from "./project_store"
import { S3Storage } from "./s3_storage"
import {
  getDefaultTaskOptions,
  getProjectOptions,
  getProjectStats,
  getTaskOptions
} from "./stats"
import { Storage } from "./storage"
import { UserManager } from "./user_manager"
import { parseProjectName } from "./util"
import { index2str } from "../common/util"
import { QueryArg } from "../const/common"
import { ServerConfig } from "../types/config"

interface TileBackendRequest {
  /** Folder containing images for this run */
  input_dir: string
  /** Scalabel JSON path generated from current project state */
  scalable_json_path: string
  /** Directory where run artifacts should be saved */
  output_dir: string
}

interface TileBackendResponse {
  /** Directory where run artifacts were saved */
  output_dir: string
  /** Full path to generated zip file */
  zip_path: string
}

const DEFAULT_TILE_BACKEND_URL = "http://127.0.0.1:8787"
const DEFAULT_TILE_BACKEND_TIMEOUT_MS = 30 * 60 * 1000

interface OpenEditSessionBody {
  sessionId?: string
  /**
   * Run the annotation auto-correct (ROI clamp + endpoint connect) on the
   * payload before the session opens. Synchronous: a single frame takes a
   * few seconds, so unlike project creation there is no background state and
   * the editor only ever shows the corrected lines.
   */
  autoCorrect?: boolean
  annotations?: {
    frames?: Array<{
      url?: string
      name?: string
      labels?: unknown[]
      videoName?: string
      timestamp?: number
      attributes?: Record<string, unknown>
      sensor?: number
    }>
    config?: {
      categories?: Array<{ name?: string }>
      attributes?: unknown[]
    }
    /**
     * `metres_per_px`: the image scale (the backend's, for the measure tool).
     * Kept on the project and echoed in the export; ignored when not a usable
     * number.
     */
    info?: { metres_per_px?: unknown }
  }
}

function validateOpenEditSessionBody(
  body: OpenEditSessionBody | undefined
): { ok: true } | { ok: false; reason: string } {
  if (body === undefined || body === null) {
    return { ok: false, reason: "Missing request body" }
  }
  if (typeof body.sessionId !== "string" || !UUID_RE.test(body.sessionId)) {
    return { ok: false, reason: "sessionId must be a valid UUID" }
  }
  if (body.autoCorrect !== undefined && typeof body.autoCorrect !== "boolean") {
    return { ok: false, reason: "autoCorrect must be a boolean" }
  }
  const ann = body.annotations
  if (ann === undefined || ann === null) {
    return { ok: false, reason: "Missing annotations" }
  }
  if (!Array.isArray(ann.frames) || ann.frames.length !== 1) {
    return {
      ok: false,
      reason: "annotations.frames must contain exactly one entry"
    }
  }
  const frame = ann.frames[0]
  if (typeof frame.url !== "string" || frame.url.length === 0) {
    return {
      ok: false,
      reason: "annotations.frames[0].url must be a non-empty string"
    }
  }
  const cats = ann.config?.categories
  if (!Array.isArray(cats) || cats.length === 0) {
    return {
      ok: false,
      reason: "annotations.config.categories must be a non-empty array"
    }
  }
  for (const c of cats) {
    if (typeof c?.name !== "string" || c.name.length === 0) {
      return { ok: false, reason: "Every category requires a non-empty name" }
    }
  }
  return { ok: true }
}

/**
 * Wraps HTTP listeners
 */
export class Listeners {
  /** the project store */
  protected projectStore: ProjectStore
  /** the user manager */
  protected userManager: UserManager
  /** server config */
  protected config: ServerConfig
  /** tile backend URL */
  protected readonly tileBackendUrl: string
  /** tile backend timeout in milliseconds */
  protected readonly tileBackendTimeoutMs: number

  /**
   * Constructor
   *
   * @param projectStore
   * @param userManager
   * @param config
   */
  constructor(
    projectStore: ProjectStore,
    userManager: UserManager,
    config: ServerConfig
  ) {
    this.projectStore = projectStore
    this.userManager = userManager
    this.config = config
    this.tileBackendUrl =
      process.env.TILE_BACKEND_URL ?? DEFAULT_TILE_BACKEND_URL
    const timeoutMs = Number(
      process.env.TILE_BACKEND_TIMEOUT_MS ?? DEFAULT_TILE_BACKEND_TIMEOUT_MS
    )
    this.tileBackendTimeoutMs =
      Number.isFinite(timeoutMs) && timeoutMs > 0
        ? timeoutMs
        : DEFAULT_TILE_BACKEND_TIMEOUT_MS
  }

  /**
   * Logs requests to static or dynamic files
   *
   * @param req
   * @param _res
   * @param next
   */
  public loggingHandler(
    req: Request,
    _res: Response,
    next: NextFunction
  ): void {
    const log = `Requesting ${req.originalUrl}`
    Logger.info(log)
    next()
  }

  /**
   * Handles getting all projects' names
   *
   * @param _req
   * @param res
   */
  public async projectNameHandler(_req: Request, res: Response): Promise<void> {
    let projects: string[]
    const defaultProjects = ["No existing project"]
    try {
      projects = await this.projectStore.getExistingProjects()
      if (projects.length === 0) {
        projects = defaultProjects
      }
    } catch (err) {
      Logger.error(err as Error)
      projects = defaultProjects
    }
    const projectNames = JSON.stringify(projects)
    res.send(projectNames)
    res.end()
  }

  /**
   * Handles posting export. Anything but the project's lines has an error
   * status: a caller that saves the answer must not take it for a project
   * without lines.
   *
   * @param req
   * @param res
   */
  public async getExportHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidGet(req, res)) {
      return
    }
    if (
      this.config.embed?.only === true &&
      !isEmbedProjectName(req.query[FormField.PROJECT_NAME])
    ) {
      res.status(400).send("Not an edit session")
      return
    }
    const projectName = this.projectNameOf(
      req.query[FormField.PROJECT_NAME],
      res
    )
    if (projectName === null) {
      return
    }

    try {
      if (!(await this.projectStore.checkProjectName(projectName))) {
        res.status(404).send("No such project")
        return
      }
      const { exportName, exportJson } = await this.buildProjectExport(
        projectName
      )
      // Set relevant header and send the exported json file
      res.attachment(exportName)
      // (UTF-8: "binary" kept only the low byte of each character, so any
      // name or value beyond U+00FF came back garbled)
      res.end(Buffer.from(exportJson, "utf8"))
    } catch (error) {
      // TODO: Be more specific about what this error may be
      Logger.error(error as Error)
      res.status(500).send("The export failed")
    }
  }

  /**
   * Generate tile-wise annotations and return the output zip.
   *
   * @param req
   * @param res
   */
  public async getTileDataHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidGet(req, res)) {
      return
    }

    const projectNameRaw = this.projectNameOf(
      req.query[FormField.PROJECT_NAME],
      res
    )
    if (projectNameRaw === null) {
      return
    }

    try {
      const projectName = parseProjectName(projectNameRaw)
      const runName = `${now()}_${this.safePathToken(projectName)}`
      const runRoot = path.resolve(
        process.cwd(),
        "scalabel_json_to_tilewise_annotation",
        "run"
      )
      const outputDir = path.join(runRoot, runName)
      await fs.ensureDir(outputDir)

      // Reuse the same export logic as "DOWNLOAD LABELS", but save it for
      // downstream processing instead of directly sending it to the browser.
      const { exportName, exportJson } = await this.buildProjectExport(
        projectName
      )
      const exportPath = path.join(outputDir, exportName)
      await fs.writeFile(exportPath, exportJson, "utf8")

      const inputDir = await this.resolveInputImageDir(projectName, outputDir)
      const tileBackendEndpoint = new URL(
        "/process",
        this.tileBackendUrl
      ).toString()
      const requestData: TileBackendRequest = {
        input_dir: inputDir,
        scalable_json_path: exportPath,
        output_dir: outputDir
      }
      const response = await axios.post<TileBackendResponse>(
        tileBackendEndpoint,
        requestData,
        {
          timeout: this.tileBackendTimeoutMs,
          headers: {
            "Content-Type": "application/json"
          }
        }
      )

      const zipPath = response.data.zip_path
      if (!(await fs.pathExists(zipPath))) {
        throw new Error(
          `Tile backend finished but zip file was not found at ${zipPath}`
        )
      }

      res.download(zipPath, path.basename(zipPath), (err) => {
        if (err !== undefined && err !== null) {
          this.failedResponse(res, err)
        }
      })
    } catch (error) {
      this.failedResponse(res, error)
    }
  }

  /**
   * Open an embedded edit session: create an ephemeral embed_<sessionId>
   * project from a JSON payload and return a labeling URL the caller can
   * iframe.
   *
   * @param req
   * @param res
   */
  public async openEditSessionHandler(
    req: Request,
    res: Response
  ): Promise<void> {
    if (this.checkInvalidPost(req, res)) {
      return
    }

    const body = req.body as OpenEditSessionBody | undefined
    const validation = validateOpenEditSessionBody(body)
    if (!validation.ok) {
      res.status(400).send(filterXSS(validation.reason))
      return
    }

    const sessionId = (body as OpenEditSessionBody).sessionId as string
    const projectName = `embed_${sessionId}`

    if (await this.projectStore.checkProjectName(projectName)) {
      res.status(409).send(`Session ${sessionId} already exists`)
      return
    }

    try {
      const fields: { [key: string]: string } = {
        [FormField.PROJECT_NAME]: projectName,
        [FormField.ITEM_TYPE]: "image",
        [FormField.LABEL_TYPE]: "polyline2d",
        [FormField.TASK_SIZE]: "1",
        [FormField.PAGE_TITLE]: "",
        [FormField.INSTRUCTIONS_URL]: "",
        [FormField.TRACKING]: "false"
      }
      const form = await parseForm(fields, this.projectStore)

      // Build FormFileData directly from the request payload.
      // parseSingleFile would do this from a file on the storage layer,
      // but we have the parsed DatasetExport in memory already.
      const annotations = (body as OpenEditSessionBody)
        .annotations as DatasetExport
      let items = annotations.frames as Array<Partial<ItemExport>>
      if ((body as OpenEditSessionBody).autoCorrect === true) {
        // Inline, before the project exists: one frame is seconds of work,
        // and the caller (an embedding app) has nothing to poll. Best-effort
        // like the project path — on failure the originals are used.
        items = await correctAnnotations(items)
      }
      const formFileData = {
        items,
        itemGroups: annotations.frameGroups ?? [],
        sensors: annotations.config.sensors ?? [],
        templates: [],
        attributes: annotations.config.attributes ?? [],
        categories: annotations.config.categories
      }

      const project = await createProject(form, formFileData)
      const [filteredProject] = filterIntersectedPolygonsInProject(project)
      // The image scale for the measure tool: kept on the project, so every
      // task (and the editor's state) carries it and the export gives it back.
      const metresPerPx = artifactMetresPerPx(annotations)
      if (metresPerPx !== null) {
        filteredProject.config.metresPerPx = metresPerPx
      }
      // The artifact's info as a whole, every key, for the export to give back.
      const info = (annotations as { info?: unknown }).info
      if (typeof info === "object" && info !== null && !Array.isArray(info)) {
        filteredProject.config.datasetInfoJson = JSON.stringify(info)
      }

      await Promise.all([
        this.projectStore.saveProject(filteredProject),
        createTasks(filteredProject, this.projectStore)
      ])

      res.status(200).json({
        labelUrl:
          `/label?project_name=${encodeURIComponent(projectName)}` +
          `&task_index=0&embedded=1`
      })
    } catch (err) {
      this.failedResponse(res, err)
    }
  }

  /**
   * Close an embedded edit session: delete the embed_<sessionId> project.
   * Idempotent (returns 404 if already cleaned up). Strictly scoped to the
   * embed_ prefix.
   *
   * @param req
   * @param res
   */
  public async closeEditSessionHandler(
    req: Request,
    res: Response
  ): Promise<void> {
    if (this.checkInvalidPost(req, res)) {
      return
    }

    const sessionId = req.query?.sessionId
    if (typeof sessionId !== "string" || !UUID_RE.test(sessionId)) {
      res.status(400).send("sessionId must be a valid UUID")
      return
    }

    const projectName = `embed_${sessionId}`
    if (!projectName.startsWith("embed_")) {
      // Defense in depth — should be unreachable.
      res.status(400).send("Refusing to delete non-embed project")
      return
    }

    if (!(await this.projectStore.checkProjectName(projectName))) {
      res.status(404).send("No such session")
      return
    }

    try {
      await this.projectStore.deleteProject(projectName)
      res.status(204).end()
    } catch (err) {
      this.failedResponse(res, err)
    }
  }

  /**
   * Log an error and answer 500 without its text, which can hold paths of the
   * server
   *
   * @param res
   * @param reason
   */
  private failedResponse(res: Response, reason: unknown): void {
    Logger.error(toError(reason))
    if (!res.headersSent) {
      res.status(500).send("Something went wrong")
    }
  }

  /**
   * Alert the user that the sent fields were illegal
   *
   * @param res
   */
  public badFormResponse(res: Response): void {
    const err = Error("Illegal fields for project creation")
    Logger.error(err)
    res.status(400).send(err.message)
  }

  /**
   * Alert the user that the task creation request was illegal
   *
   * @param res
   */
  public badTaskResponse(res: Response): void {
    const err = Error("Illegal fields for task creation")
    Logger.error(err)
    res.status(400).send(err.message)
  }

  /**
   * Error if it's not a post request
   *
   * @param req
   * @param res
   */
  public checkInvalidPost(req: Request, res: Response): boolean {
    if (req.method !== "POST") {
      res.sendStatus(404)
      res.end()
      return true
    }
    return false
  }

  /**
   * Error if it's not a get request
   * By default, also requires non-empty queryArg parameters
   *
   * @param req
   * @param res
   * @param requireParam
   */
  public checkInvalidGet(
    req: Request,
    res: Response,
    requireParam: boolean = true
  ): boolean {
    if (req.method !== "GET" || (requireParam && req.query === {})) {
      res.sendStatus(404)
      res.end()
      return true
    }
    return false
  }

  /**
   * The project name of a request. It ends up in storage paths, so anything
   * that is not the name of one folder is answered with 400, in every mode.
   *
   * @param name the value from the request
   * @param res
   * @returns the name, or null when the request has been answered
   */
  private projectNameOf(name: unknown, res: Response): string | null {
    if (!isSingleFolderName(name)) {
      res.status(400).send("Not a project name")
      return null
    }
    return name
  }

  /**
   * Handles posted project from internal data
   * Items file not required, since items can be added later
   *
   * @param req
   * @param res
   */
  public async postProjectInternalHandler(
    req: Request,
    res: Response
  ): Promise<void> {
    if (this.checkInvalidPost(req, res)) {
      return
    }

    if (
      req.body === undefined ||
      req.body.fields === undefined ||
      req.body.files === undefined
    ) {
      return this.badFormResponse(res)
    }

    /**
     * Use the region/bucket specified in the request
     * to access the item/category/attribute files
     */
    const s3Path = req.body.fields.s3_path as string
    let storage: Storage
    try {
      storage = new S3Storage(s3Path)
    } catch (err) {
      Logger.error(err as Error)
      return this.badFormResponse(res)
    }
    storage.setExt("")
    await this.createProjectFromDicts(
      storage,
      req.body.fields,
      req.body.files,
      false,
      res
    )
  }

  /**
   * Handles posted project from form data
   * Items file required
   *
   * @param req
   * @param res
   */
  public async postProjectHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidPost(req, res)) {
      return
    }

    if (req.fields === undefined || req.files === undefined) {
      return this.badFormResponse(res)
    }

    const fields = req.fields as { [key: string]: string }
    const formFiles = req.files as { [key: string]: File | undefined }
    const files: { [key: string]: string } = {}
    for (const key of Object.keys(formFiles)) {
      const file = formFiles[key]
      if (file !== undefined && file.size !== 0) {
        files[key] = file.filepath
      }
    }

    const storage = new FileStorage("")
    storage.setExt("")
    await this.createProjectFromDicts(storage, fields, files, true, res)
  }

  /**
   * Handles tasks being added to a project
   *
   * @param req
   * @param res
   */
  public async postTasksHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidPost(req, res)) {
      return
    }

    if (
      req.body === undefined ||
      req.body.items === undefined ||
      req.body.projectName === undefined
    ) {
      this.badTaskResponse(res)
      return
    }

    // TODO: This if clause aims to solve the lgtm alert.
    // Could be removed in the future if better way found.
    if (req.body.items !== "examples/image_list.yml") {
      throw Error(`req.body.items should be "examples/image_list.yml" here.`)
    }

    // Read in the data
    const storage = new FileStorage("")
    storage.setExt("")
    const items = await readConfig<Array<Partial<ItemExport>>>(
      storage,
      req.body.items,
      []
    )
    let project: Project
    let projectName: string
    try {
      projectName = parseProjectName(req.body.projectName)
      if (!isSingleFolderName(projectName)) {
        throw new Error("Not a project name")
      }
      project = await this.projectStore.loadProject(projectName)
    } catch (err) {
      Logger.error(err as Error)
      this.badTaskResponse(res)
      return
    }

    // Update the project with the new items
    const itemStartNum = project.items.length
    project.items = project.items.concat(items)
    await this.projectStore.saveProject(project)

    // Update the tasks, make sure not to combine old and new items
    project.items = items
    const oldTasks = await this.projectStore.getTasksInProject(projectName)
    const taskStartNum = oldTasks.length
    await createTasks(project, this.projectStore, taskStartNum, itemStartNum)

    res.sendStatus(200)
  }

  /**
   * Get the labeling stats
   *
   * @param req
   * @param res
   */
  public async statsHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidGet(req, res)) {
      return
    }

    const projectName = this.projectNameOf(req.query.name, res)
    if (projectName === null) {
      return
    }

    try {
      const savedTasks = await this.projectStore.loadTaskStates(projectName)
      const stats = getProjectStats(savedTasks)
      res.send(JSON.stringify(stats))
    } catch (err) {
      this.failedResponse(res, err)
    }
  }

  /**
   * Return dashboard info
   *
   * @param req
   * @param res
   */
  public async dashboardHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidGet(req, res)) {
      return
    }

    const projectName = this.projectNameOf(req.query.name, res)
    if (projectName === null) {
      return
    }

    try {
      const project = await this.projectStore.loadProjectInfo(projectName)
      const projectMetaData = getProjectOptions(project)

      const taskKeys = await this.projectStore.getTaskKeysInProject(projectName)

      let taskOptions: TaskOptions[] = []
      taskKeys.forEach((_taskKey: string) => {
        taskOptions = taskOptions.concat(getDefaultTaskOptions(project.config))
      })

      const numUsers = await this.userManager.countUsers(projectName)
      const contents: DashboardContents = {
        projectMetaData,
        taskMetaDatas: taskOptions,
        taskKeys,
        numUsers,
        // Empty once a project is fully corrected (or was never corrected at
        // all), which the dashboard reads as "every task ready".
        correctionStatuses: getProjectStatuses(projectName)
      }

      res.send(JSON.stringify(contents))
    } catch (err) {
      this.failedResponse(res, err)
    }
  }

  /**
   * Delete a project
   *
   * @param req
   * @param res
   */
  public async deleteProjectHandler(
    req: Request,
    res: Response
  ): Promise<void> {
    if (this.checkInvalidGet(req, res)) {
      return
    }

    const projectName = this.projectNameOf(
      req.query[FormField.PROJECT_NAME],
      res
    )
    if (projectName === null) {
      return
    }

    await this.projectStore.deleteProject(projectName)

    res.sendStatus(200)
  }

  /**
   * Return task metadata
   *
   * @param req
   * @param res
   */
  public async taskMetaDataHandler(req: Request, res: Response): Promise<void> {
    if (this.checkInvalidGet(req, res)) {
      return
    }

    const projectName = this.projectNameOf(
      req.query[QueryArg.PROJECT_NAME],
      res
    )
    if (projectName === null) {
      return
    }
    const taskId = req.query[QueryArg.TASK_ID]
    if (!isTaskId(taskId)) {
      res.status(400).send("Not a task id")
      return
    }

    try {
      const savedState = await this.projectStore.loadState(projectName, taskId)
      const savedTask = savedState.task
      const taskOption = getTaskOptions(savedTask)

      res.send(JSON.stringify(taskOption))
    } catch (err) {
      Logger.info((err as Error).message)
      const project = await this.projectStore.loadProjectInfo(projectName)
      res.send(JSON.stringify(getDefaultTaskOptions(project.config)))
    }
  }

  /**
   * Build project export payload (same content as GET /getExport).
   *
   * @param projectName
   */
  private async buildProjectExport(
    projectName: string
  ): Promise<{ exportName: string; exportJson: string }> {
    // Grab the latest submissions from all tasks
    const tasks = await this.projectStore.getTasksInProject(projectName)
    const dataset: DatasetExport = {
      frames: [],
      config: {
        attributes: [],
        categories: []
      }
    }
    let items: ItemExport[] = []
    // Load the latest submission for each task to export
    for (const task of tasks) {
      try {
        const taskId = task.config.taskId
        const state = await this.projectStore.loadState(projectName, taskId)
        items = items.concat(convertStateToExport(state))
        if (dataset.config.attributes?.length === 0) {
          dataset.config.attributes = state.task.config.attributes
        }
        if (dataset.config.categories?.length === 0) {
          dataset.config.categories = state.task.config.treeCategories
        }
      } catch (error) {
        if (isEmbedProjectName(projectName)) {
          // (an edit session is exported to be saved over the job's lines, so
          // a state that cannot be read is an error, not a frame without lines)
          throw error
        }
        Logger.info((error as Error).message)
        for (const itemToLoad of task.items) {
          const url = Object.values(itemToLoad.urls)[0]
          const timestamp = getSubmissionTime(task.progress.submissions)
          items.push({
            name: url,
            url,
            sensor: -1,
            timestamp,
            videoName: itemToLoad.videoName,
            attributes: {},
            labels: []
          })
        }
      }
    }
    dataset.frames = items
    // An embedded session opened with an info object (the image scale and
    // any other fact) gives it back unchanged, so the lines saved and opened
    // again keep their scale (and an unedited save stays equal to the lines
    // it opened with). Whether Measure shows feet is decided on opening.
    const datasetInfoJson = tasks[0]?.config.datasetInfoJson
    if (datasetInfoJson !== undefined) {
      dataset.info = JSON.parse(datasetInfoJson) as DatasetInfoExport
    }
    return {
      exportName: getExportName(projectName),
      exportJson: JSON.stringify(dataset, null, "  ")
    }
  }

  /**
   * Resolve an input directory containing images for tile generation.
   *
   * @param projectName
   * @param outputDir
   */
  private async resolveInputImageDir(
    projectName: string,
    outputDir: string
  ): Promise<string> {
    const project = await this.projectStore.loadProject(projectName)
    const imagePaths: string[] = []
    for (const item of project.items) {
      const itemUrl = item.url
      if (typeof itemUrl !== "string" || itemUrl.length === 0) {
        continue
      }
      const localImagePath = this.resolveLocalItemPath(itemUrl)
      if (await fs.pathExists(localImagePath)) {
        imagePaths.push(localImagePath)
      } else {
        Logger.info(`Skipping missing item path: ${localImagePath}`)
      }
    }

    if (imagePaths.length === 0) {
      throw new Error(
        `No project images were found under storage.itemDir=${this.config.storage.itemDir}`
      )
    }

    // Always stage into a dedicated flat input directory so only the selected
    // project images are processed (and unrelated images are excluded).
    const stagedInputDir = path.join(outputDir, "_input_images")
    await fs.ensureDir(stagedInputDir)
    const seenNames = new Set<string>()
    for (const imagePath of imagePaths) {
      const imageName = path.basename(imagePath)
      if (seenNames.has(imageName)) {
        throw new Error(
          `Duplicate image filename "${imageName}" found across multiple directories.`
        )
      }
      seenNames.add(imageName)
      await fs.copy(imagePath, path.join(stagedInputDir, imageName))
    }
    return stagedInputDir
  }

  /**
   * Convert a project item URL to a filesystem path in storage.itemDir.
   *
   * @param itemUrl
   */
  private resolveLocalItemPath(itemUrl: string): string {
    let urlPath = itemUrl.trim()
    if (/^https?:\/\//i.test(urlPath)) {
      try {
        urlPath = new URL(urlPath).pathname
      } catch {
        // Fall through to best-effort string normalization.
      }
    }
    const normalizedUrlPath = urlPath.replace(/\\/g, "/")
    const itemPrefixMatch = normalizedUrlPath.match(/(?:^|\/)items\/(.+)$/i)
    if (itemPrefixMatch !== null && itemPrefixMatch[1] !== undefined) {
      const relativePath = itemPrefixMatch[1]
      return path.resolve(
        this.config.storage.itemDir,
        ...relativePath.split("/").filter((segment) => segment.length > 0)
      )
    }
    if (path.isAbsolute(normalizedUrlPath)) {
      return normalizedUrlPath
    }
    return path.resolve(
      this.config.storage.itemDir,
      normalizedUrlPath.replace(/^\/+/, "")
    )
  }

  /**
   * Convert a project name into a safe filesystem token.
   *
   * @param value
   */
  private safePathToken(value: string): string {
    const token = value.replace(/[^a-zA-Z0-9._-]/g, "_")
    return token.length > 0 ? token : "project"
  }

  /**
   * Finishes project creation using processed dicts
   *
   * @param storage
   * @param itemsRequired
   * @param res
   */
  private async createProjectFromDicts(
    storage: Storage,
    fields: { [key: string]: string },
    files: { [key: string]: string },
    itemsRequired: boolean,
    res: Response
  ): Promise<void> {
    try {
      // Parse form from request
      const form = await parseForm(fields, this.projectStore)
      // Parse item, category, and attribute data from the form
      const formFileData =
        Object.keys(files).length > 1
          ? await parseFiles(storage, form.labelType, files, itemsRequired)
          : await parseSingleFile(storage, form.labelType, files)
      // Create the project from the form data
      const project = await createProject(form, formFileData)
      const [filteredProject, msg] = filterIntersectedPolygonsInProject(project)

      await Promise.all([
        this.projectStore.saveProject(filteredProject),
        // Create tasks then save them
        createTasks(filteredProject, this.projectStore)
      ])

      // Respond BEFORE correcting. Correction takes minutes per task and the
      // browser gives up after ten, so the project is created with its original
      // annotations and each task is corrected and re-saved in the background.
      // The dashboard disables a task's link until its correction lands.
      if (filteredProject.config.autoCorrect === true) {
        const chunks = splitIntoTaskChunks(filteredProject, index2str)
        correctProjectInBackground(
          filteredProject,
          chunks,
          async (chunk, corrected) => {
            // Rebuild this task from the corrected frames using the same
            // conversion project creation used, so the saved task is identical
            // to one created from already-corrected input.
            await createTasks(
              { ...filteredProject, items: corrected },
              this.projectStore,
              chunk.taskIndex,
              chunk.taskIndex * filteredProject.config.taskSize
            )
          }
        )
      }

      res.send(filterXSS(msg))
    } catch (err) {
      Logger.error(err as Error)
      // Alert the user that something failed
      res.status(400).send(filterXSS((err as Error).message))
    }
  }
}
