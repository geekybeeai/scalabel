import Logger from "./logger"
import { toError } from "./middleware/asyncHandler"

/**
 * Logs a promise rejection nobody handled. Without a listener Node ends the
 * process, and with it every open editor.
 *
 * @param reason
 */
export function logRejection(reason: unknown): void {
  Logger.error(toError(reason))
}

/**
 * Keeps the server up when a promise rejects and nobody handles it.
 */
export function keepServingAfterRejections(): void {
  process.on("unhandledRejection", logRejection)
}
