/**
 * Which project, session and task names the server accepts.
 *
 * Names from a request end up in file paths and Redis keys (`path.ts`), so
 * they are checked before anything is read or written.
 */

/** A session id as the embedding app makes it. */
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What the project of an embedded edit session starts with. */
export const EMBED_PREFIX = "embed_"

/** A task id as `index2str` makes it. */
const TASK_ID_RE = /^\d{6}$/

/**
 * Whether a name is that of an embedded edit session: `embed_<uuid>`, the only
 * form `/openEditSession` creates.
 *
 * @param name any value: it comes from a query or a socket message
 */
export function isEmbedProjectName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.startsWith(EMBED_PREFIX) &&
    UUID_RE.test(name.slice(EMBED_PREFIX.length))
  )
}

/**
 * Whether a value is a task id the server makes itself (six digits).
 *
 * @param taskId any value: it comes from a socket message
 */
export function isTaskId(taskId: unknown): taskId is string {
  return typeof taskId === "string" && TASK_ID_RE.test(taskId)
}

/**
 * Whether a project name names one folder right under the projects folder: not
 * empty, not `.` or `..`, and without a path separator.
 *
 * @param name any value: it comes from a query
 */
export function isSingleFolderName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !/[/\\]/.test(name)
  )
}
