import Logger from "./logger"
import { isEmbedProjectName } from "./names"
import { ProjectStore } from "./project_store"

export interface EmbedProjectMeta {
  /** Project name */
  name: string
  /** Milliseconds since epoch of last activity, undefined => not known */
  lastActivityMs?: number
}

/**
 * Returns the names of the edit sessions (embed_<uuid>, see names.ts) whose
 * last activity is older than the TTL. A session whose last activity is not
 * known is kept: it may be in use. An ordinary project whose name merely
 * starts with embed_ is never touched.
 *
 * Pure function — exported for unit testing without a live filesystem.
 *
 * @param projects
 * @param nowMs
 * @param ttlMinutes
 */
export function findExpiredEmbedProjects(
  projects: EmbedProjectMeta[],
  nowMs: number,
  ttlMinutes: number
): string[] {
  const ttlMs = ttlMinutes * 60 * 1000
  const cutoff = nowMs - ttlMs
  return projects
    .filter((p) => isEmbedProjectName(p.name))
    .filter((p) => p.lastActivityMs !== undefined && p.lastActivityMs <= cutoff)
    .map((p) => p.name)
}

/**
 * When a session was last worked on (`ProjectStore.getLastActivityMs`), or
 * undefined when that cannot be read: a failed lookup must not delete it.
 *
 * @param projectStore
 * @param projectName
 */
async function getProjectLastActivityMs(
  projectStore: ProjectStore,
  projectName: string
): Promise<number | undefined> {
  try {
    return await projectStore.getLastActivityMs(projectName)
  } catch (err) {
    Logger.error(err as Error)
    return undefined
  }
}

/**
 * Deletes the edit sessions nobody worked on for the TTL.
 *
 * @param projectStore
 * @param sessionTtlMinutes
 */
export async function cleanUpEmbedProjects(
  projectStore: ProjectStore,
  sessionTtlMinutes: number
): Promise<void> {
  try {
    const names = (await projectStore.getExistingProjects()).filter((name) =>
      isEmbedProjectName(name)
    )
    const metas: EmbedProjectMeta[] = await Promise.all(
      names.map(async (name) => ({
        name,
        lastActivityMs: await getProjectLastActivityMs(projectStore, name)
      }))
    )
    const expired = findExpiredEmbedProjects(
      metas,
      Date.now(),
      sessionTtlMinutes
    )
    for (const name of expired) {
      try {
        await projectStore.deleteProject(name)
        Logger.info(`embed_cleanup: deleted ${name}`)
      } catch (err) {
        Logger.error(err as Error)
      }
    }
  } catch (err) {
    Logger.error(err as Error)
  }
}

/**
 * Starts a setInterval that periodically deletes expired edit sessions.
 * Returns the timer handle so callers can cancel during shutdown.
 *
 * @param projectStore
 * @param cleanupIntervalMinutes
 * @param sessionTtlMinutes
 */
export function startEmbedCleanup(
  projectStore: ProjectStore,
  cleanupIntervalMinutes: number,
  sessionTtlMinutes: number
): NodeJS.Timer {
  return setInterval(() => {
    void cleanUpEmbedProjects(projectStore, sessionTtlMinutes)
  }, cleanupIntervalMinutes * 60 * 1000)
}
