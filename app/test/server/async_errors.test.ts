import express from "express"
import request from "supertest"

import { serverConfig } from "../../src/server/defaults"
import Logger from "../../src/server/logger"
import { asyncHandler } from "../../src/server/middleware/asyncHandler"
import errorHandler from "../../src/server/middleware/errorHandler"
import {
  keepServingAfterRejections,
  logRejection
} from "../../src/server/rejections"

describe("errors of async route handlers", () => {
  let logged: jest.SpyInstance

  beforeEach(() => {
    logged = jest.spyOn(Logger, "error").mockImplementation(() => undefined)
  })

  afterEach(() => {
    logged.mockRestore()
  })

  const appWith = (
    handler: Parameters<typeof asyncHandler>[0]
  ): express.Application => {
    const app = express()
    app.get("/x", asyncHandler(handler))
    app.use(errorHandler(serverConfig))
    return app
  }

  test("a rejection is logged and answered with 500, without its text", async () => {
    const response = await request(
      appWith(async () => {
        throw new Error("no such file /srv/data/projects/a")
      })
    ).get("/x")
    expect(response.status).toBe(500)
    expect(response.body).toEqual({ code: "500", data: "Something went wrong" })
    expect((logged.mock.calls[0][0] as Error).message).toContain("/srv/data")
  })

  test("an answer already on its way is cut off, not answered twice", async () => {
    const app = appWith(async (_req, res) => {
      res.write("half")
      throw new Error("lost the connection")
    })
    await expect(request(app).get("/x")).rejects.toThrow()
    expect(logged).toHaveBeenCalledTimes(1)
  })

  test("a handler that answers is left alone", async () => {
    const response = await request(
      appWith(async (_req, res) => {
        res.send("ok")
      })
    ).get("/x")
    expect(response.text).toBe("ok")
    expect(logged).not.toHaveBeenCalled()
  })

  test("a rejection nobody handles is logged", () => {
    const on = jest.spyOn(process, "on").mockReturnValue(process)
    keepServingAfterRejections()
    expect(on).toHaveBeenCalledWith("unhandledRejection", logRejection)
    on.mockRestore()
    logRejection("plain text")
    expect((logged.mock.calls[0][0] as Error).message).toBe("plain text")
  })
})
