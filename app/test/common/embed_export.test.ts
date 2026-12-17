import {
  claimEmbedAction,
  editorExport,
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

  test("uses the server's copy when every edit is confirmed", async () => {
    sessionWithOneLine()
    const server = editorExport()
    window.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, json: async () => server })
    const got = await fetchEmbedExport(50)
    expect(got.annotations).toBe(server)
  })

  test("saves the editor's own lines when an edit is never confirmed", async () => {
    sessionWithOneLine()
    setEmbedSynchronizer({ numActionsPendingSave: 1, actionQueue: [] })
    window.fetch = jest.fn()
    const got = await fetchEmbedExport(50)
    expect(window.fetch).not.toBeCalled()
    expect(drawn(got.annotations)?.poly2d?.[0].vertices).toEqual([
      [10, 20],
      [300, 20]
    ])
  })

  test("and when the server answers with an empty drawing", async () => {
    sessionWithOneLine()
    const empty = editorExport()
    empty.frames[0].labels = []
    for (const answer of [{ frames: [], config: {} }, empty, {}]) {
      window.fetch = jest
        .fn()
        .mockResolvedValue({ ok: true, json: async () => answer })
      const got = await fetchEmbedExport(50)
      expect(drawn(got.annotations)).toBeDefined()
    }
  })

  test("and when the server's session is gone", async () => {
    sessionWithOneLine()
    window.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw new Error("Unexpected end of JSON input")
      }
    })
    const got = await fetchEmbedExport(50)
    expect(drawn(got.annotations)).toBeDefined()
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
