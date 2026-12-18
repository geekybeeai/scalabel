import { convertStateToExport } from "../server/export"
import { DatasetExport } from "../types/export"
import Session from "./session"

/** The embedded edit session's current lines, as the parent page receives them. */
export interface EmbedExport {
  /** the parent's session id (the project is embed_<sessionId>) */
  sessionId: string
  /** the session's lines (Scalabel export) */
  annotations: unknown
  /**
   * edits were still on their way to the server when the export was made: the
   * server's copy of the session is still being written to
   */
  pending: boolean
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
 * The embedded session's lines for the parent page to save or turn: the
 * editor's own lines, which hold every edit the user made and are what the
 * user sees. The server's saved copy is not used: it can miss an edit that
 * never reached it, or that it lost, with nothing to tell (the review of
 * #11: a moved vertex keeps every line count the same).
 *
 * Edits still on their way to the server are waited for first (at most
 * `timeoutMs`), so the server's copy holds them too; `pending` says whether
 * some were still on their way.
 *
 * @param timeoutMs longest wait for pending edits
 * @throws when the editor's lines cannot be read (the caller reports it)
 */
export async function fetchEmbedExport(
  timeoutMs = SAVE_WAIT_MS
): Promise<EmbedExport> {
  const projectName = Session.store.getState().present.task.config.projectName
  const sessionId = projectName.replace(/^embed_/, "")
  const annotations = editorExport()
  let pending = false
  try {
    await waitForSaved(timeoutMs)
  } catch (err) {
    pending = true
    // eslint-disable-next-line no-console
    console.warn(
      `[embed] ${(err as Error).message}; the editor's lines are saved, ` +
        "the server's copy may not have every edit"
    )
  }
  return { sessionId, annotations, pending }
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
