import _ from "lodash"

import * as action from "../../src/action/common"
import { drawHistory } from "../../src/common/draw_history"
import {
  addMeasurePoint,
  clearMeasure,
  getMeasuredLine,
  getMeasurePoints,
  isMeasureMode,
  onMeasureArmedChange,
  setMeasureCursor,
  setMeasuredLine,
  setMeasureMode,
  setMeasureSubMode
} from "../../src/common/measure_state"
import Session, { getState } from "../../src/common/session"
import {
  armFreeform,
  resetFreeform
} from "../../src/common/freeform_select_state"
import { disarmOneShotTools } from "../../src/common/tool_arming"
import { LabelTypeName } from "../../src/const/common"
import {
  currentMeasuredLine,
  findMeasuredLine,
  snapMeasurePoint
} from "../../src/drawable/2d/polyline_measure"
import { makeLabel, makePathPoint2D } from "../../src/functional/states"
import { PathPointType } from "../../src/types/state"
import { initializeTestingObjects } from "./util"

/**
 * Seed a polyline into item 0.
 *
 * @param id label id
 * @param vertices the anchors
 * @param category the category index
 */
function seedLine(id: string, vertices: number[][], category = 0): void {
  const shapes = vertices.map(([x, y]) =>
    makePathPoint2D({ x, y, pointType: PathPointType.LINE, label: [id] })
  )
  const label = makeLabel(
    {
      id,
      item: 0,
      type: LabelTypeName.POLYLINE_2D,
      category: [category],
      shapes: shapes.map((shape) => shape.id)
    },
    false
  )
  Session.dispatch(action.addLabel(0, label, shapes))
}

/**
 * Seed a polyline with one curve: a straight from (0,0) to (100,0), then a
 * cubic to (200,100).
 *
 * @param id label id
 */
function seedCurvedLine(id: string): void {
  const pts: Array<[number, number, PathPointType]> = [
    [0, 0, PathPointType.LINE],
    [100, 0, PathPointType.LINE],
    [150, 0, PathPointType.CURVE],
    [200, 50, PathPointType.CURVE],
    [200, 100, PathPointType.LINE]
  ]
  const shapes = pts.map(([x, y, pointType]) =>
    makePathPoint2D({ x, y, pointType, label: [id] })
  )
  const label = makeLabel(
    {
      id,
      item: 0,
      type: LabelTypeName.POLYLINE_2D,
      category: [0],
      shapes: shapes.map((shape) => shape.id)
    },
    false
  )
  Session.dispatch(action.addLabel(0, label, shapes))
}

const visible = {
  hideLabels: false,
  hiddenLabelTypes: [],
  hiddenCategories: []
}

describe("measure tool state", () => {
  afterEach(() => {
    setMeasureMode(false)
    setMeasureSubMode("points")
  })

  test("two clicks give two points; a third starts again", () => {
    setMeasureMode(true)
    addMeasurePoint({ x: 0, y: 0 })
    expect(getMeasurePoints()).toEqual({
      first: { x: 0, y: 0 },
      second: null,
      cursor: null
    })
    expect(setMeasureCursor({ x: 30, y: 40 })).toBe(true)
    expect(getMeasurePoints().cursor).toEqual({ x: 30, y: 40 })
    addMeasurePoint({ x: 60, y: 80 })
    expect(getMeasurePoints()).toEqual({
      first: { x: 0, y: 0 },
      second: { x: 60, y: 80 },
      cursor: null
    })
    // the cursor no longer moves a finished measurement
    expect(setMeasureCursor({ x: 1, y: 1 })).toBe(false)
    addMeasurePoint({ x: 5, y: 5 })
    expect(getMeasurePoints().first).toEqual({ x: 5, y: 5 })
    expect(getMeasurePoints().second).toBeNull()
  })

  test("the cursor is ignored while the tool is off or nothing is picked", () => {
    expect(setMeasureCursor({ x: 1, y: 1 })).toBe(false)
    setMeasureMode(true)
    expect(setMeasureCursor({ x: 1, y: 1 })).toBe(false)
  })

  test("Esc order: clear the measurement first, then nothing left to clear", () => {
    setMeasureMode(true)
    addMeasurePoint({ x: 0, y: 0 })
    expect(clearMeasure()).toBe(true)
    expect(clearMeasure()).toBe(false)
    expect(isMeasureMode()).toBe(true)
  })

  test("arming another tool closes the measure tool", () => {
    let armedChanges = 0
    const off = onMeasureArmedChange(() => armedChanges++)
    setMeasureMode(true)
    addMeasurePoint({ x: 0, y: 0 })
    setMeasureCursor({ x: 3, y: 4 })
    disarmOneShotTools()
    off()
    expect(isMeasureMode()).toBe(false)
    expect(getMeasurePoints()).toEqual({
      first: null,
      second: null,
      cursor: null
    })
    // only arming and disarming reach the toolbar, not every cursor move
    expect(armedChanges).toBe(2)
  })
})

describe("measure a line", () => {
  test("picks the nearest visible line and gives its length; changes nothing", () => {
    initializeTestingObjects()
    drawHistory.reset()
    seedLine("a", [
      [0, 0],
      [300, 0],
      [300, 400]
    ])
    seedLine("b", [
      [0, 50],
      [100, 50]
    ])
    const before = _.cloneDeep(getState().task.items[0].labels)

    const near = findMeasuredLine({ x: 150, y: 5 }, 20, visible)
    expect(near?.labelId).toBe("a")
    expect(near?.lengthPx).toBeCloseTo(700, 6)

    const other = findMeasuredLine({ x: 50, y: 44 }, 20, visible)
    expect(other?.labelId).toBe("b")
    expect(other?.lengthPx).toBeCloseTo(100, 6)

    expect(findMeasuredLine({ x: 150, y: 200 }, 20, visible)).toBeNull()

    // read only: labels unchanged, nothing on the undo stack
    expect(getState().task.items[0].labels).toEqual(before)
    expect(drawHistory.canUndo()).toBe(false)
  })

  test("hidden lines are not measured", () => {
    initializeTestingObjects()
    seedLine(
      "hidden",
      [
        [0, 0],
        [100, 0]
      ],
      1
    )
    // (a new line is selected, and a selected line stays on screen)
    Session.dispatch(action.changeSelect({ labels: {} }))
    expect(
      findMeasuredLine({ x: 50, y: 2 }, 20, {
        ...visible,
        hiddenCategories: [1]
      })
    ).toBeNull()
    expect(
      findMeasuredLine({ x: 50, y: 2 }, 20, { ...visible, hideLabels: true })
    ).toBeNull()
    expect(findMeasuredLine({ x: 50, y: 2 }, 20, visible)?.labelId).toBe(
      "hidden"
    )
  })

  test("the picked line is kept for the readout until cleared", () => {
    setMeasureMode(true)
    setMeasureSubMode("line")
    expect(getMeasuredLine()).toBeNull()
    setMeasuredLine({ labelId: "a", lengthPx: 700, path: [] })
    expect(getMeasuredLine()?.lengthPx).toBe(700)
    // switching the way to measure drops it
    setMeasureSubMode("points")
    expect(getMeasuredLine()).toBeNull()
    setMeasureSubMode("line")
    setMeasuredLine({ labelId: "a", lengthPx: 700, path: [] })
    expect(clearMeasure()).toBe(true)
    expect(getMeasuredLine()).toBeNull()
    setMeasureMode(false)
    setMeasureSubMode("points")
  })

  test("in the curves-only view only lines with curves are measured, by their curves", () => {
    initializeTestingObjects()
    seedLine("straight", [
      [0, 200],
      [100, 200]
    ])
    seedCurvedLine("curved")
    // a straight line is not drawn in that view: not measured
    expect(findMeasuredLine({ x: 50, y: 202 }, 20, visible, true)).toBeNull()
    expect(findMeasuredLine({ x: 50, y: 202 }, 20, visible)?.labelId).toBe(
      "straight"
    )
    // the curved line's straight part is hidden too; its curve is picked
    expect(findMeasuredLine({ x: 50, y: 2 }, 20, visible, true)).toBeNull()
    const onCurve = findMeasuredLine({ x: 185, y: 40 }, 20, visible, true)
    expect(onCurve?.labelId).toBe("curved")
    expect(onCurve?.lengthPx).toBeGreaterThan(100 + 100 * Math.SQRT2 * 0.9)
  })

  test("the measured line is read as it stands now (an undo after the click)", () => {
    initializeTestingObjects()
    drawHistory.reset()
    seedLine("a", [
      [0, 0],
      [300, 0]
    ])
    setMeasureMode(true)
    setMeasureSubMode("line")
    setMeasuredLine(findMeasuredLine({ x: 150, y: 2 }, 20, visible))
    expect(currentMeasuredLine()?.lengthPx).toBeCloseTo(300, 6)
    // the line changes after the click (here replaced, as a sync would)
    Session.dispatch(action.deleteLabel(0, "a"))
    seedLine("a", [
      [0, 0],
      [0, 400]
    ])
    expect(currentMeasuredLine()?.lengthPx).toBeCloseTo(400, 6)
    expect(currentMeasuredLine()?.path).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 400 }
    ])
    // and gone when the line is gone
    Session.dispatch(action.deleteLabel(0, "a"))
    expect(currentMeasuredLine()).toBeNull()
    setMeasureMode(false)
    setMeasureSubMode("points")
  })

  test("arming the rectangle or freeform select closes Measure", () => {
    setMeasureMode(true)
    addMeasurePoint({ x: 0, y: 0 })
    armFreeform()
    expect(isMeasureMode()).toBe(false)
    resetFreeform()
  })
})

describe("a measured point snaps to the drawn lines", () => {
  beforeEach(() => {
    initializeTestingObjects()
    drawHistory.reset()
  })

  test("to a visible line only, and nothing is changed", () => {
    seedLine("a", [
      [0, 0],
      [300, 0]
    ])
    seedLine(
      "hidden",
      [
        [0, 50],
        [300, 50]
      ],
      1
    )
    const before = _.cloneDeep(getState().task.items[0].labels)
    const view = { ...visible, hiddenCategories: [1] }
    expect(snapMeasurePoint({ x: 150, y: 5 }, 8, view)).toEqual({
      x: 150,
      y: 0
    })
    expect(snapMeasurePoint({ x: 150, y: 47 }, 8, view)).toEqual({
      x: 150,
      y: 47
    })
    expect(snapMeasurePoint({ x: 150, y: 47 }, 8, visible)).toEqual({
      x: 150,
      y: 50
    })
    expect(
      snapMeasurePoint({ x: 150, y: 5 }, 8, { ...visible, hideLabels: true })
    ).toEqual({ x: 150, y: 5 })
    expect(getState().task.items[0].labels).toEqual(before)
    expect(drawHistory.canUndo()).toBe(false)
  })

  test("to a selected line that stays on screen while labels or its type are hidden", () => {
    seedLine("a", [
      [0, 0],
      [300, 0]
    ])
    seedLine("b", [
      [0, 50],
      [300, 50]
    ])
    Session.dispatch(action.changeSelect({ labels: { 0: ["a"] } }))
    const views = [
      { ...visible, hideLabels: true },
      { ...visible, hiddenLabelTypes: [LabelTypeName.POLYLINE_2D as string] }
    ]
    for (const view of views) {
      expect(snapMeasurePoint({ x: 150, y: 5 }, 8, view)).toEqual({
        x: 150,
        y: 0
      })
      expect(findMeasuredLine({ x: 150, y: 5 }, 8, view)?.labelId).toBe("a")
      // the line that is not selected is not drawn, so not measured
      expect(snapMeasurePoint({ x: 150, y: 45 }, 8, view)).toEqual({
        x: 150,
        y: 45
      })
      expect(findMeasuredLine({ x: 150, y: 45 }, 8, view)).toBeNull()
    }
    // a hidden category hides a selected line too
    expect(
      snapMeasurePoint({ x: 150, y: 5 }, 8, {
        ...visible,
        hiddenCategories: [0]
      })
    ).toEqual({ x: 150, y: 5 })
  })

  test("onto a curve as drawn, never onto its control points", () => {
    seedCurvedLine("curved")
    // the control point (150, 0) is off the curve
    const on = snapMeasurePoint({ x: 150, y: 1 }, 20, visible)
    expect(on).not.toEqual({ x: 150, y: 0 })
    expect(on.y).toBeGreaterThan(5)
    // the curve's ends are vertices
    expect(snapMeasurePoint({ x: 199, y: 97 }, 8, visible)).toEqual({
      x: 200,
      y: 100
    })
  })

  test("in the curves-only view only the drawn curves count", () => {
    seedCurvedLine("curved")
    const straightPart = { x: 50, y: 3 }
    expect(snapMeasurePoint(straightPart, 8, visible)).toEqual({ x: 50, y: 0 })
    expect(snapMeasurePoint(straightPart, 8, visible, true)).toEqual(
      straightPart
    )
    expect(snapMeasurePoint({ x: 97, y: 2 }, 8, visible, true)).toEqual({
      x: 100,
      y: 0
    })
  })
})
