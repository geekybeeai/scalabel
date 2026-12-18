import {
  claimEmbedAction,
  fetchEmbedExport,
  isEmbedActionBusy,
  onEmbedActionBusyChange,
  releaseEmbedAction,
  setEmbedSynchronizer,
  waitForSaved
} from "../../src/common/embed_export"
import Session from "../../src/common/session"
import { ADD_LABELS } from "../../src/const/action"
import { LabelTypeName } from "../../src/const/common"
import { makePathPoint2D, makeLabel } from "../../src/functional/states"
import { AddLabelsAction } from "../../src/types/action"
import { DatasetExport, LabelExport } from "../../src/types/export"
import { IdType, PathPointType } from "../../src/types/state"
import { setupTestStore } from "../components/util"
import { testJson } from "../test_states/test_image_objects"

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

describe("fetchEmbedExport", () => {
  const realFetch = window.fetch
  afterEach(() => {
    window.fetch = realFetch
  })

  /**
   * The line drawn in the editor, in an export
   *
   * @param annotations
   */
  const drawn = (annotations: unknown): LabelExport | undefined =>
    (annotations as DatasetExport).frames[0].labels.find(
      (label) => label.poly2d?.[0]?.vertices[0][0] === 10
    )

  /** a session with one line drawn in the editor */
  function sessionWithOneLine(): void {
    setupTestStore(testJson)
    const points = [
      [10, 20],
      [300, 20]
    ].map(([x, y]) => makePathPoint2D({ x, y, pointType: PathPointType.LINE }))
    const label = makeLabel({
      item: 0,
      type: LabelTypeName.POLYLINE_2D,
      category: [0],
      shapes: points.map((p): IdType => p.id)
    })
    points.forEach((p) => (p.label = [label.id]))
    const action: AddLabelsAction = {
      type: ADD_LABELS,
      actionId: "a",
      sessionId: "s",
      userId: "u",
      timestamp: 0,
      itemIndices: [0],
      labels: [[label]],
      shapes: [[points]]
    }
    Session.store.dispatch(action)
  }

  test("hands over the editor's own lines, never the server's copy", async () => {
    sessionWithOneLine()
    setEmbedSynchronizer({ numActionsPendingSave: 0, actionQueue: [] })
    window.fetch = jest.fn()
    const got = await fetchEmbedExport(50)
    expect(window.fetch).not.toBeCalled()
    expect(got.pending).toBe(false)
    expect(drawn(got.annotations)?.poly2d?.[0].vertices).toEqual([
      [10, 20],
      [300, 20]
    ])
  })

  test("says so when an edit is never confirmed, and still saves it", async () => {
    sessionWithOneLine()
    setEmbedSynchronizer({ numActionsPendingSave: 1, actionQueue: [] })
    const got = await fetchEmbedExport(50)
    expect(got.pending).toBe(true)
    expect(drawn(got.annotations)).toBeDefined()
  })

  test("an editor copy that cannot be read is an error for the caller", async () => {
    sessionWithOneLine()
    const config = Session.store.getState().present.task.config
    const saved = config.datasetInfoJson
    ;(config as { datasetInfoJson?: string }).datasetInfoJson = "{not json"
    try {
      await expect(fetchEmbedExport(50)).rejects.toThrow()
    } finally {
      ;(config as { datasetInfoJson?: string }).datasetInfoJson = saved
    }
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
