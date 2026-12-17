import { convertStateToExport } from "../server/export"
import { DatasetExport } from "../types/export"
import Session from "./session"

/** The embedded edit session's current lines, as the parent page receives them. */
export interface EmbedExport {
  /** the parent's session id (the project is embed_<sessionId>) */
  sessionId: string
  /** the session's lines (Scalabel export) */
  annotations: unknown
}

/** What the export needs to know of the Synchronizer: are edits still on their way to the server? */
interface PendingSaves {
  /** actions sent and not yet acknowledged */
  numActionsPendingSave: number
  /** actions queued while the socket is not connected */
  actionQueue: unknown[]
}

/** Longest wait for pending edits to reach the server before the export (ms). */
export const SAVE_WAIT_MS = 10000

/** How often the pending edits are checked while waiting (ms). */
const SAVE_POLL_MS = 100

let synchronizer: PendingSaves | null = null

/**
 * Register the session's Synchronizer (session_init), so an export waits for
 * edits still on their way to the server.
 *
 * @param sync
 */
export function setEmbedSynchronizer(sync: PendingSaves | null): void {
  synchronizer = sync
}

/** Whether edits are sent but not acknowledged, or queued unsent. */
function hasPendingSaves(): boolean {
  return (
    synchronizer !== null &&
    (synchronizer.numActionsPendingSave > 0 ||
      synchronizer.actionQueue.length > 0)
  )
}

/**
 * Wait until every edit made in the editor has reached the server, at most
 * `timeoutMs`.
 *
 * @param timeoutMs
 * @throws when edits are still pending after `timeoutMs` (a slow or lost
 * connection): the export would miss them
 */
export async function waitForSaved(timeoutMs = SAVE_WAIT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (hasPendingSaves()) {
    if (Date.now() >= deadline) {
      throw new Error("your latest edits have not reached the server yet")
    }
    await new Promise((resolve) => setTimeout(resolve, SAVE_POLL_MS))
  }
}

/**
 * The editor's own lines in the server's export format (listeners.ts
 * buildProjectExport): what the user sees, with every edit, whether or not it
 * reached the server.
 */
export function editorExport(): DatasetExport {
  const state = Session.store.getState().present
  const config = state.task.config
  const dataset: DatasetExport = {
    frames: convertStateToExport(state),
    config: {
      attributes: config.attributes ?? [],
      categories: config.treeCategories ?? []
    }
  }
  if (config.datasetInfoJson !== undefined) {
    dataset.info = JSON.parse(config.datasetInfoJson)
  }
  // (as the server's answer arrives: plain JSON, without undefined values)
  return JSON.parse(JSON.stringify(dataset)) as DatasetExport
}

/**
 * How many lines each frame of an export holds; null when it has no frames
 *
 * @param dataset
 */
function lineCounts(dataset: Partial<DatasetExport> | null): string | null {
  const frames = dataset?.frames
  return Array.isArray(frames)
    ? frames.map((f) => f.labels?.length ?? 0).join(",")
    : null
}

/**
 * Read the embedded session's current lines from the server's saved state
 * (/getExport), the copy the parent page saves or turns. Edits still on their
 * way to the server (a vertex moved just before the click, or queued while
 * the socket was down) are waited for first, so the export holds them.
 *
 * When the server cannot confirm the edits in time, or cannot give the export
 * (its session is gone: it then answers with an empty one), the editor hands
 * over its own lines instead: they hold every edit, and the user is never left
 * with edits that cannot be saved, or with an empty drawing.
 *
 * @param timeoutMs longest wait for pending edits
 */
export async function fetchEmbedExport(
  timeoutMs = SAVE_WAIT_MS
): Promise<EmbedExport> {
  const projectName = Session.store.getState().present.task.config.projectName
  const sessionId = projectName.replace(/^embed_/, "")
  try {
    await waitForSaved(timeoutMs)
    const resp = await fetch(
      `./getExport?project_name=${encodeURIComponent(projectName)}`
    )
    if (!resp.ok) {
      throw new Error(`getExport returned ${resp.status}`)
    }
    const annotations: Partial<DatasetExport> = await resp.json()
    if (lineCounts(annotations) !== lineCounts(editorExport())) {
      throw new Error("the server's lines are not the editor's")
    }
    return { sessionId, annotations }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      `[embed] the server's copy is not used (${(err as Error).message}); ` +
        "saving the editor's own lines"
    )
    return { sessionId, annotations: editorExport() }
  }
}

/*
 * One action handing the lines to the parent at a time: Save & Close and
 * Rotate image share this flag, so neither can start while the other is in
 * flight. Save & Close keeps it (the parent closes the editor); Rotate keeps
 * it until the parent says its dialog has closed.
 */
let embedActionBusy = false
const busyListeners = new Set<() => void>()

/** Whether Save & Close or Rotate image is in flight. */
export function isEmbedActionBusy(): boolean {
  return embedActionBusy
}

/**
 * Take the flag; false when another action holds it.
 */
export function claimEmbedAction(): boolean {
  if (embedActionBusy) {
    return false
  }
  embedActionBusy = true
  busyListeners.forEach((fn) => fn())
  return true
}

/** Give the flag back. */
export function releaseEmbedAction(): void {
  embedActionBusy = false
  busyListeners.forEach((fn) => fn())
}

/**
 * Be told when the flag changes; returns the unsubscribe function.
 *
 * @param fn
 */
export function onEmbedActionBusyChange(fn: () => void): () => void {
  busyListeners.add(fn)
  return () => {
    busyListeners.delete(fn)
  }
}
