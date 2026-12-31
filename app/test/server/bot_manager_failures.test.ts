import { Bot } from "../../src/server/bot"
import { BotManager } from "../../src/server/bot_manager"
import { serverConfig } from "../../src/server/defaults"
import { RedisClient } from "../../src/server/redis_client"
import { RedisPubSub } from "../../src/server/redis_pub_sub"

jest.mock("../../src/server/bot")
jest.mock("../../src/server/redis_client")

describe("a bot whose record cannot be saved", () => {
  const message = JSON.stringify({
    projectName: "project",
    taskIndex: 0,
    sessionId: "sessionId",
    userId: "user",
    address: "address",
    bot: false
  })

  test("is not started, so the next session starts the only one", async () => {
    const client = new RedisClient(serverConfig.redis)
    jest.spyOn(client, "exists").mockResolvedValue(false)
    const set = jest
      .spyOn(client, "set")
      .mockRejectedValueOnce(new Error("connection lost"))
    const manager = new BotManager(
      serverConfig.bot,
      new RedisPubSub(client),
      client
    )
    // (the poll of a bot that runs would keep the test open)
    jest.useFakeTimers()
    try {
      await expect(manager.handleRegister("", message)).rejects.toThrow(
        "connection lost"
      )
      expect(Bot).not.toHaveBeenCalled()

      set.mockResolvedValue(undefined)
      await manager.handleRegister("", message)
      expect(Bot).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })
})
