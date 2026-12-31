import { NextFunction, Request, RequestHandler, Response } from "express"

import HttpException from "../exception/httpException"
import Logger from "../logger"

/**
 * Turns what was thrown or rejected into an Error, for the log.
 *
 * @param reason
 */
export function toError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason))
}

/**
 * An async route handler for Express 4, which does not wait for the promise of
 * a handler: when it rejects, no answer is sent and the rejection ends the
 * process. Here the error is logged and the request is answered with 500,
 * without the error's own text (it can hold paths of the server).
 *
 * @param handler
 */
export function asyncHandler(
  handler: (req: Request, res: Response) => Promise<void>
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    // (called inside the chain: an error thrown before the promise counts too)
    Promise.resolve()
      .then(async () => await handler(req, res))
      .catch((reason: unknown) => {
        Logger.error(toError(reason))
        next(new HttpException(500, "Something went wrong"))
      })
  }
}
