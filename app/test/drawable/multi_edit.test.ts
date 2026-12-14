import * as action from "../../src/action/common"
import { drawHistory } from "../../src/common/draw_history"
import { GrabMode, GrabState } from "../../src/common/grab_move_state"
import {
  clearMarked,
  getMarked,
  markLabels,
  toggleMarked
} from "../../src/common/multi_delete_state"
import Session, { getState } from "../../src/common/session"
import { LabelTypeName } from "../../src/const/common"
import { runFreeformSelect } from "../../src/drawable/2d/freeform_select"
import {
  markedLineIds,
  setMarkedCategory
} from "../../src/drawable/2d/multi_edit"
import { commitGrab } from "../../src/drawable/2d/polyline_grab_move"
import { getShapes } from "../../src/functional/state_util"
import { makeLabel, makePathPoint2D } from "../../src/functional/states"
import { PathPoint2DType, PathPointType } from "../../src/types/state"
import { initializeTestingObjects } from "./util"

/**
 * Seed a polyline with a fixed label id into item 0.
 *
 * @param labelId the label id
 * @param vertices [x, y] pairs (plain LINE vertices)
 * @param category the category index
 */
function seedLine(labelId: string, vertices: number[][], category = 0): void {
  const shapes = vertices.map(([x, y]) =>
    makePathPoint2D({ x, y, pointType: PathPointType.LINE, label: [labelId] })
  )
  const label = makeLabel(
    {
      id: labelId,
      item: 0,
      type: LabelTypeName.POLYLINE_2D,
      category: [category],
      shapes: shapes.map((s) => s.id)
    },
    false
  )
  Session.dispatch(action.addLabel(0, label, shapes))
}

/**
 * The category of a line in item 0.
 *
 * @param labelId the line
 */
function categoryOf(labelId: string): number[] {
  return getState().task.items[0].labels[labelId].category
}

/**
 * The [x, y] points of a line in item 0.
 *
 * @param labelId the line
 */
function pointsOf(labelId: string): number[][] {
  return (getShapes(getState(), 0, labelId) as PathPoint2DType[]).map((p) => [
    p.x,
    p.y
  ])
}

/** Every label id in item 0. */
function ids(): string[] {
  return Object.keys(getState().task.items[0].labels).sort()
}

/**
 * A finished group carry, as the canvas hands it to commitGrab.
 *
 * @param labelIds the carried lines
 * @param mode move or copy
 * @param dx offset x
 * @param dy offset y
 */
function groupGrab(
  labelIds: string[],
  mode: GrabMode,
  dx: number,
  dy: number
): GrabState {
  return {
    labelId: labelIds[0],
    labelIds,
    group: true,
    itemIndex: 0,
    mode,
    originX: 0,
    originY: 0,
    offsetX: dx,
    offsetY: dy
  }
}

/** Three lines, A and B marked, C not. */
function setup(): void {
  initializeTestingObjects()
  drawHistory.reset()
  clearMarked()
  seedLine("lineA", [
    [0, 0],
    [100, 0]
  ])
  seedLine("lineB", [
    [0, 50],
    [100, 50]
  ])
  seedLine("lineC", [
    [0, 90],
    [100, 90]
  ])
  toggleMarked("lineA")
  toggleMarked("lineB")
}

describe("line type of all marked lines", () => {
  beforeEach(setup)

  test("sets every marked line, leaves the rest", () => {
    expect(setMarkedCategory(2)).toBe(2)
    expect(categoryOf("lineA")).toEqual([2])
    expect(categoryOf("lineB")).toEqual([2])
    expect(categoryOf("lineC")).toEqual([0])
    // The marks stay, so the set can be moved or deleted next.
    expect(getMarked().sort()).toEqual(["lineA", "lineB"])
  })

  test("is ONE undo step, and redo applies it again", () => {
    setMarkedCategory(2)
    expect(drawHistory.undo()).toBe(true)
    expect(categoryOf("lineA")).toEqual([0])
    expect(categoryOf("lineB")).toEqual([0])
    // Nothing else was on the stack.
    expect(drawHistory.undo()).toBe(false)
    expect(drawHistory.redo()).toBe(true)
    expect(categoryOf("lineA")).toEqual([2])
    expect(categoryOf("lineB")).toEqual([2])
  })

  test("undo keeps the points as they were", () => {
    const before = pointsOf("lineA")
    setMarkedCategory(1)
    drawHistory.undo()
    expect(pointsOf("lineA")).toEqual(before)
  })

  test("lines already of that type are skipped; none left = no undo step", () => {
    expect(setMarkedCategory(0)).toBe(0)
    expect(drawHistory.undo()).toBe(false)
  })

  test("nothing marked = no change", () => {
    clearMarked()
    expect(setMarkedCategory(1)).toBe(0)
    expect(categoryOf("lineA")).toEqual([0])
  })

  test("stale marks (deleted lines) are ignored", () => {
    Session.dispatch(action.deleteLabel(0, "lineB"))
    expect(markedLineIds(getState(), 0)).toEqual(["lineA"])
    expect(setMarkedCategory(1)).toBe(1)
    expect(categoryOf("lineA")).toEqual([1])
  })
})

describe("move and copy the marked set", () => {
  beforeEach(setup)

  test("move shifts every marked line, same ids, marks kept", () => {
    expect(
      commitGrab(groupGrab(["lineA", "lineB"], GrabMode.MOVE, 10, 5))
    ).toBe("moved")
    expect(ids()).toEqual(["lineA", "lineB", "lineC"])
    expect(pointsOf("lineA")).toEqual([
      [10, 5],
      [110, 5]
    ])
    expect(pointsOf("lineB")).toEqual([
      [10, 55],
      [110, 55]
    ])
    expect(pointsOf("lineC")).toEqual([
      [0, 90],
      [100, 90]
    ])
    expect(getState().task.items[0].labels.lineA.manual).toBe(true)
    expect(getMarked().sort()).toEqual(["lineA", "lineB"])
  })

  test("move is ONE undo step; redo moves both again", () => {
    commitGrab(groupGrab(["lineA", "lineB"], GrabMode.MOVE, 10, 5))
    expect(drawHistory.undo()).toBe(true)
    expect(pointsOf("lineA")).toEqual([
      [0, 0],
      [100, 0]
    ])
    expect(pointsOf("lineB")).toEqual([
      [0, 50],
      [100, 50]
    ])
    expect(drawHistory.undo()).toBe(false)
    expect(drawHistory.redo()).toBe(true)
    expect(pointsOf("lineA")).toEqual([
      [10, 5],
      [110, 5]
    ])
    expect(pointsOf("lineB")).toEqual([
      [10, 55],
      [110, 55]
    ])
  })

  test("a zero move does nothing and records nothing", () => {
    expect(commitGrab(groupGrab(["lineA", "lineB"], GrabMode.MOVE, 0, 0))).toBe(
      "miss"
    )
    expect(drawHistory.undo()).toBe(false)
  })

  test("copy adds shifted copies, keeps the originals, marks the copies", () => {
    expect(
      commitGrab(groupGrab(["lineA", "lineB"], GrabMode.COPY, 0, 20))
    ).toBe("copied")
    const all = ids()
    expect(all).toHaveLength(5)
    const copies = all.filter((id) => !["lineA", "lineB", "lineC"].includes(id))
    expect(copies).toHaveLength(2)
    const copyPoints = copies.map(pointsOf).sort((a, b) => a[0][1] - b[0][1])
    expect(copyPoints).toEqual([
      [
        [0, 20],
        [100, 20]
      ],
      [
        [0, 70],
        [100, 70]
      ]
    ])
    expect(pointsOf("lineA")).toEqual([
      [0, 0],
      [100, 0]
    ])
    expect(getMarked().sort()).toEqual(copies.sort())
    for (const id of copies) {
      const label = getState().task.items[0].labels[id]
      expect(label.category).toEqual([0])
      expect(label.manual).toBe(true)
    }
  })

  test("copy is ONE undo step; redo brings both copies back", () => {
    commitGrab(groupGrab(["lineA", "lineB"], GrabMode.COPY, 0, 20))
    expect(drawHistory.undo()).toBe(true)
    expect(ids()).toEqual(["lineA", "lineB", "lineC"])
    expect(drawHistory.undo()).toBe(false)
    expect(drawHistory.redo()).toBe(true)
    expect(ids()).toHaveLength(5)
  })

  test("undo of a copy puts the marks back on the originals; redo on the copies", () => {
    markLabels(["lineA", "lineB"])
    commitGrab(groupGrab(["lineA", "lineB"], GrabMode.COPY, 0, 20))
    const copies = getMarked()
    expect(copies.sort()).not.toEqual(["lineA", "lineB"])
    expect(drawHistory.undo()).toBe(true)
    expect(getMarked().sort()).toEqual(["lineA", "lineB"])
    expect(drawHistory.redo()).toBe(true)
    expect(getMarked().sort()).toEqual(copies.sort())
    expect(markedLineIds(getState(), 0).sort()).toEqual(copies.sort())
  })

  test("one-line W/E is unchanged: a single carry still records one line", () => {
    const single: GrabState = {
      ...groupGrab(["lineC"], GrabMode.MOVE, 5, 0),
      group: false
    }
    expect(commitGrab(single)).toBe("moved")
    expect(pointsOf("lineC")).toEqual([
      [5, 90],
      [105, 90]
    ])
    expect(pointsOf("lineA")).toEqual([
      [0, 0],
      [100, 0]
    ])
    expect(drawHistory.undo()).toBe(true)
    expect(pointsOf("lineC")).toEqual([
      [0, 90],
      [100, 90]
    ])
  })
})

describe("crossing rectangle marks touching lines", () => {
  beforeEach(() => {
    initializeTestingObjects()
    clearMarked()
  })

  test("window marks enclosed only; crossing marks touching too", () => {
    seedLine("inside", [
      [10, 10],
      [20, 20]
    ])
    seedLine("touching", [
      [30, 30],
      [200, 200]
    ])
    seedLine("outside", [
      [500, 500],
      [600, 600]
    ])
    const box = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 0, y: 50 }
    ]
    const visibility = {
      hideLabels: false,
      hiddenLabelTypes: [],
      hiddenCategories: []
    }
    expect(runFreeformSelect(box, visibility)).toBe(1)
    expect(getMarked()).toEqual(["inside"])
    clearMarked()
    expect(runFreeformSelect(box, visibility, "crossing")).toBe(2)
    expect(getMarked().sort()).toEqual(["inside", "touching"])
  })

  test("crossing respects hidden line types", () => {
    seedLine("shown", [
      [30, 30],
      [200, 200]
    ])
    seedLine(
      "hidden",
      [
        [-30, 25],
        [200, 25]
      ],
      1
    )
    const box = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 0, y: 50 }
    ]
    expect(
      runFreeformSelect(
        box,
        { hideLabels: false, hiddenLabelTypes: [], hiddenCategories: [1] },
        "crossing"
      )
    ).toBe(1)
    expect(getMarked()).toEqual(["shown"])
  })
})
