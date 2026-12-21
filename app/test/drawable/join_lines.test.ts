import * as action from "../../src/action/common"
import { setCutMode } from "../../src/common/cut_state"
import { drawHistory } from "../../src/common/draw_history"
import { editorExport } from "../../src/common/embed_export"
import Session, { getState } from "../../src/common/session"
import { LabelTypeName } from "../../src/const/common"
import { Label2DHandler } from "../../src/drawable/2d/label2d_handler"
import { performCut } from "../../src/drawable/2d/polyline_cut"
import { getShapes } from "../../src/functional/state_util"
import { makeLabel, makePathPoint2D } from "../../src/functional/states"
import { Size2D } from "../../src/math/size2d"
import { PathPoint2DType, PathPointType } from "../../src/types/state"
import { initializeTestingObjects, mouseDown, mouseMove, mouseUp } from "./util"

/**
 * Seed a polyline into item 0.
 *
 * @param id the label id
 * @param vertices [x, y] pairs
 * @param types one letter per vertex: L anchor, C curve control point
 */
function seed(id: string, vertices: number[][], types: string): void {
  const shapes = vertices.map(([x, y], i) =>
    makePathPoint2D({
      x,
      y,
      pointType: types[i] === "C" ? PathPointType.CURVE : PathPointType.LINE,
      label: [id]
    })
  )
  const label = makeLabel(
    {
      id,
      item: 0,
      type: LabelTypeName.POLYLINE_2D,
      category: [2],
      shapes: shapes.map((s) => s.id)
    },
    false
  )
  Session.dispatch(action.addLabel(0, label, shapes))
}

/**
 * Drag one end of a drawn line onto a point (the snap and the join on
 * release, as the user does it).
 *
 * @param handler the label handler
 * @param labelId the dragged line
 * @param atStart drag its start (else its end)
 * @param to where it is dropped
 */
function dragEnd(
  handler: Label2DHandler,
  labelId: string,
  atStart: boolean,
  to: number[]
): void {
  const list = Session.label2dList.labelList
  const index = list.findIndex((l) => l.labelId === labelId)
  const handles = getShapes(getState(), 0, labelId) as PathPoint2DType[]
  // (the drawable's handles hold a midpoint between two anchors)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const count = (list[index] as any)._points.length as number
  const handle = atStart ? 1 : count
  const p = atStart ? handles[0] : handles[handles.length - 1]
  const size = new Size2D(1000, 1000)
  mouseMove(handler, p.x, p.y, size, index, handle)
  mouseDown(handler, p.x, p.y, index, handle)
  mouseMove(
    handler,
    (p.x + to[0]) / 2,
    (p.y + to[1]) / 2 + 3,
    size,
    index,
    handle
  )
  mouseMove(handler, to[0] + 0.5, to[1] + 0.5, size, index, handle)
  mouseUp(handler, to[0] + 0.5, to[1] + 0.5, index, handle)
}

/** The one line left, checked whole. */
function joinedLine(): PathPoint2DType[] {
  const labels = getState().task.items[0].labels
  expect(Object.keys(labels)).toHaveLength(1)
  const [id] = Object.keys(labels)
  const points = getShapes(getState(), 0, id) as PathPoint2DType[]
  points.forEach((p) => expect(p).toBeDefined())
  // (Save & Continue and Rotate image read the lines this way)
  expect(() => editorExport()).not.toThrow()
  return points
}

const BUMP = [
  [0, 100],
  [100, 100],
  [150, 100],
  [180, 20],
  [200, 20],
  [220, 20],
  [250, 100],
  [300, 100],
  [400, 100]
]

describe("joining two lines end to end (one dragged onto the other)", () => {
  afterEach(() => setCutMode(false))

  test.each([
    ["a curve", "LLCCLCCLL"],
    ["straight spans", "LLLLLLLLL"]
  ])("cut on %s, then joined back: one whole line", (_name, types) => {
    const [handler] = initializeTestingObjects()
    drawHistory.reset()
    seed("curb", BUMP, types)
    setCutMode(true)
    expect(performCut({ x: 200, y: 20 }, 8, 8)).toBe("cut")
    setCutMode(false)
    const other = Object.keys(getState().task.items[0].labels).find(
      (id) => id !== "curb"
    ) as string
    dragEnd(handler, other, true, [200, 20])
    const points = joinedLine()
    expect(points.map((p) => [p.x, p.y])).toEqual(BUMP)
    const letters = points.map((p) =>
      p.pointType === PathPointType.CURVE ? "C" : "L"
    )
    expect(letters.join("")).toBe(types)
  })

  test.each([[true], [false]])(
    "two lines drawn apart (dragging the first line: %s)",
    (dragFirst) => {
      const [handler] = initializeTestingObjects()
      drawHistory.reset()
      seed("a", BUMP.slice(0, 3), "LLL")
      seed("b", [[150, 100], ...BUMP.slice(7)], "LLL")
      if (dragFirst) {
        dragEnd(handler, "a", false, [150, 100])
      } else {
        dragEnd(handler, "b", true, [150, 100])
      }
      expect(joinedLine()).toHaveLength(5)
    }
  )
})

describe("dragging a midpoint adds a vertex", () => {
  test("the new vertex is kept and the line still reads", () => {
    const [handler] = initializeTestingObjects()
    drawHistory.reset()
    seed("curb", BUMP.slice(0, 3), "LLL")
    const list = Session.label2dList.labelList
    const index = list.findIndex((l) => l.labelId === "curb")
    // (handles: anchor, midpoint, anchor, midpoint, anchor)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mid = (list[index] as any)._points[1] as { x: number; y: number }
    expect([mid.x, mid.y]).toEqual([50, 100])
    const size = new Size2D(1000, 1000)
    mouseMove(handler, mid.x, mid.y, size, index, 2)
    mouseDown(handler, mid.x, mid.y, index, 2)
    mouseMove(handler, 50, 80, size, index, 2)
    mouseMove(handler, 50, 60, size, index, 2)
    mouseUp(handler, 50, 60, index, 2)
    const points = joinedLine()
    expect(points.map((p) => [p.x, p.y])).toEqual([
      [0, 100],
      [50, 60],
      [100, 100],
      [150, 100]
    ])
  })
})

describe("a point's edit in the state", () => {
  test("a new point of a line still there is made; one of a deleted line is not", () => {
    initializeTestingObjects()
    seed(
      "kept",
      [
        [0, 0],
        [10, 0]
      ],
      "LL"
    )
    seed(
      "gone",
      [
        [0, 50],
        [10, 50]
      ],
      "LL"
    )
    Session.dispatch(action.deleteLabels([0], [["gone"]]))
    const before = Object.keys(getState().task.items[0].shapes).length
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {})
    try {
      Session.dispatch(
        action.changeShapes(
          0,
          ["new_kept", "new_gone", "new_none"],
          [
            makePathPoint2D({ x: 5, y: 5, label: ["kept"] }),
            makePathPoint2D({ x: 5, y: 55, label: ["gone"] }),
            makePathPoint2D({ x: 5, y: 95 })
          ]
        )
      )
      const shapes = getState().task.items[0].shapes
      expect(Object.keys(shapes)).toHaveLength(before + 1)
      expect(shapes.new_kept).toMatchObject({ x: 5, y: 5, id: "new_kept" })
      expect(shapes.new_gone).toBeUndefined()
      expect(shapes.new_none).toBeUndefined()
      // (a point left out is said out loud, so a caller that forgets its line
      // shows at once)
      const said = warn.mock.calls.map((c) => String(c[0]))
      expect(
        said.some((m) => m.includes("new_gone") && m.includes("gone"))
      ).toBe(true)
      expect(
        said.some((m) => m.includes("new_none") && m.includes("names no line"))
      ).toBe(true)
      expect(said.some((m) => m.includes("new_kept"))).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })
})
