import Session from "./session"

/** The embedded edit session's current lines, as the parent page receives them. */
export interface EmbedExport {
  /** the parent's session id (the project is embed_<sessionId>) */
  sessionId: string
  /** the session's lines (Scalabel export) */
  annotations: unknown
}

/**
 * Read the embedded session's current lines from the server's saved state
 * (/getExport), the copy the parent page saves or turns.
 *
 * @throws when the server cannot give the export
 */
export async function fetchEmbedExport(): Promise<EmbedExport> {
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
