import * as fs from "fs-extra"
import * as path from "path"

import { parseConfig, validateConfig } from "../../src/server/config"
import { getTestDir } from "../../src/server/path"
import { ServerConfig } from "../../src/types/config"

describe("embed.only in the config file", () => {
  let dir: string

  beforeAll(() => {
    dir = getTestDir("config-data")
  })

  afterAll(() => {
    fs.removeSync(dir)
  })

  /**
   * The config of a file with these lines, as the server reads it.
   *
   * @param lines the embed part
   */
  async function read(lines: string): Promise<ServerConfig> {
    const file = path.join(dir, "config.yml")
    fs.outputFileSync(file, `http:\n    port: 8686\n${lines}\n`)
    const config = parseConfig(file)
    await validateConfig(config)
    return config
  }

  test.each([
    ["embed:\n    only: true", true],
    ["embed:\n    only: false", false],
    ["embed:\n    sessionTtlMinutes: 60", false],
    ["", false]
  ])("%j is accepted", async (lines, only) => {
    expect((await read(lines)).embed?.only).toBe(only)
  })

  test.each(["only:", "only: ~", 'only: ""', 'only: "true"', "only: 1"])(
    "%j stops the server: it would start open",
    async (line) => {
      await expect(read(`embed:\n    ${line}`)).rejects.toThrow("embed.only")
    }
  )

  test.each(["embed:", "embed:\nonly: true", "embed: true"])(
    "%j stops the server too: its settings are not under it",
    async (lines) => {
      await expect(read(lines)).rejects.toThrow("embed in config")
    }
  )

  test("cannot be on together with user management", async () => {
    const user = "user:\n    on: true"
    await expect(read(`embed:\n    only: true\n${user}`)).rejects.toThrow(
      "embed.only and user.on"
    )
    // (user management alone stops for its own reason here: no Cognito settings)
    await expect(read(user)).rejects.toThrow("Cognito setting missed")
  })
})
