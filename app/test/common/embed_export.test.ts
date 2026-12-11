import {
  claimEmbedAction,
  isEmbedActionBusy,
  onEmbedActionBusyChange,
  releaseEmbedAction,
  setEmbedSynchronizer,
  waitForSaved
} from "../../src/common/embed_export"

afterEach(() => {
  setEmbedSynchronizer(null)
  releaseEmbedAction()
})

describe("waitForSaved", () => {
  test("returns at once with nothing pending", async () => {
    setEmbedSynchronizer({ numActionsPendingSave: 0, actionQueue: [] })
    await expect(waitForSaved(50)).resolves.toBeUndefined()
  })

  test("waits until the edits sent and queued reach the server", async () => {
    const sync = { numActionsPendingSave: 1, actionQueue: [{}] as unknown[] }
    setEmbedSynchronizer(sync)
    setTimeout(() => {
      sync.numActionsPendingSave = 0
      sync.actionQueue = []
    }, 150)
    await expect(waitForSaved(2000)).resolves.toBeUndefined()
  })

  test("gives up when edits stay pending, so the export does not miss them", async () => {
    setEmbedSynchronizer({ numActionsPendingSave: 0, actionQueue: [{}] })
    await expect(waitForSaved(150)).rejects.toThrow(
      "your latest edits have not reached the server yet"
    )
  })
})

describe("the shared in-flight flag", () => {
  test("one action at a time, and listeners hear each change", () => {
    const heard: boolean[] = []
    const off = onEmbedActionBusyChange(() => heard.push(isEmbedActionBusy()))
    expect(claimEmbedAction()).toBe(true)
    expect(claimEmbedAction()).toBe(false)
    releaseEmbedAction()
    expect(claimEmbedAction()).toBe(true)
    off()
    releaseEmbedAction()
    expect(heard).toEqual([true, false, true])
  })
})
