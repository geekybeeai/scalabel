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
 * Read the embedded session's current lines from the server's saved state
 * (/getExport), the copy the parent page saves or turns. Edits still on their
 * way to the server (a vertex moved just before the click, or queued while
 * the socket was down) are waited for first, so the export holds them.
 *
 * @throws when the edits do not reach the server in time, or the server
 * cannot give the export
 */
export async function fetchEmbedExport(): Promise<EmbedExport> {
  await waitForSaved()
  const projectName = Session.store.getState().present.task.config.projectName
  const sessionId = projectName.replace(/^embed_/, "")
  const resp = await fetch(
    `./getExport?project_name=${encodeURIComponent(projectName)}`
  )
  if (!resp.ok) {
    throw new Error(`getExport returned ${resp.status}`)
  }
  return { sessionId, annotations: await resp.json() }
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
