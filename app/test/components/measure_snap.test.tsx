import * as React from "react"

import * as action from "../../src/action/common"
import {
  getMeasurePoints,
  setMeasureMode,
  setMeasureSubMode
} from "../../src/common/measure_state"
import Session, { dispatch, getState } from "../../src/common/session"
import { Label2dCanvas } from "../../src/components/label2d_canvas"
import { LabelTypeName } from "../../src/const/common"
import { Label2DList } from "../../src/drawable/2d/label2d_list"
import { makeLabel, makePathPoint2D } from "../../src/functional/states"
import { PathPointType } from "../../src/types/state"
import { testJson } from "../test_states/test_image_objects"
import { setUpLabel2dCanvas } from "./canvas_util"
import { setupTestStore } from "./util"

const canvasRef = React.createRef<Label2dCanvas>()
let unsubscribe: () => void

/**
 * A mouse event of the canvas.
 *
 * @param type
 * @param x
 * @param y
 * @param altKey
 */
function mouse(
  type: string,
  x: number,
  y: number,
  altKey: boolean
): React.MouseEvent<HTMLCanvasElement> {
  return new MouseEvent(type, {
    clientX: x,
    clientY: y,
    altKey
  }) as unknown as React.MouseEvent<HTMLCanvasElement>
}

/**
 * Move the mouse there.
 *
 * @param x
 * @param y
 * @param altKey
 */
function move(x: number, y: number, altKey = false): void {
  canvasRef.current?.onMouseMove(mouse("mousemove", x, y, altKey))
}

/**
 * Click there.
 *
 * @param x
 * @param y
 * @param altKey
 */
function click(x: number, y: number, altKey = false): void {
  move(x, y, altKey)
  canvasRef.current?.onMouseDown(mouse("mousedown", x, y, altKey))
  canvasRef.current?.onMouseUp(mouse("mouseup", x, y, altKey))
}

/**
 * Add a line to the image.
 *
 * @param id
 * @param vertices
 */
function addLine(id: string, vertices: Array<[number, number]>): void {
  const shapes = vertices.map(([x, y]) =>
    makePathPoint2D({ x, y, pointType: PathPointType.LINE, label: [id] })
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
  dispatch(action.addLabel(0, label, shapes))
}

beforeEach(() => {
  Session.label2dList = new Label2DList()
  setupTestStore(testJson)
  Session.images.length = 0
  Session.images.push({ [-1]: new Image(1000, 1000) })
  unsubscribe = Session.store.subscribe(() => {
    const state = getState()
    Session.label2dList.updateState(state)
    canvasRef.current?.updateState(state)
  })
  dispatch(action.loadItem(0, -1))
  setUpLabel2dCanvas(dispatch, canvasRef, 1000, 1000)
  addLine("near", [
    [100, 200],
    [500, 200]
  ])
  addLine("far", [
    [100, 262],
    [500, 262]
  ])
  setMeasureSubMode("points")
  setMeasureMode(true)
})

afterEach(() => {
  setMeasureMode(false)
  unsubscribe()
})

test("a width reads the distance between the two lines, live and clicked", () => {
  const before = getState().task.items[0]
  click(300, 205)
  expect(getMeasurePoints().first).toEqual({ x: 300, y: 200 })
  // the moving end: free between the lines, then on the other line
  move(300, 230)
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 230 })
  move(300, 256)
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 262 })
  click(300, 267)
  expect(getMeasurePoints().second).toEqual({ x: 300, y: 262 })
  // Measure only reads
  expect(getState().task.items[0]).toBe(before)
})

test("a line's end is preferred", () => {
  click(497, 202)
  expect(getMeasurePoints().first).toEqual({ x: 500, y: 200 })
})

test("with Alt held the points stay where they are put", () => {
  click(300, 205, true)
  expect(getMeasurePoints().first).toEqual({ x: 300, y: 205 })
  move(300, 256, true)
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 256 })
  // let go: it snaps again
  move(300, 257)
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 262 })
  click(300, 267, true)
  expect(getMeasurePoints().second).toEqual({ x: 300, y: 267 })
})

test("Alt pressed or let go with the mouse at rest: the readout follows", () => {
  const alt = (type: string, held: boolean): KeyboardEvent =>
    new KeyboardEvent(type, { key: "Alt", altKey: held })
  // nothing is measured yet: nothing changes
  move(300, 205)
  canvasRef.current?.onKeyDown(alt("keydown", true))
  canvasRef.current?.onKeyUp(alt("keyup", false))
  expect(getMeasurePoints().cursor).toBeNull()

  click(300, 205)
  move(300, 256)
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 262 })
  canvasRef.current?.onKeyDown(alt("keydown", true))
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 256 })
  canvasRef.current?.onKeyUp(alt("keyup", false))
  expect(getMeasurePoints().cursor).toEqual({ x: 300, y: 262 })
})

test("the reach is the same on screen at every zoom", () => {
  const canvas = canvasRef.current as unknown as { displayToImageRatio: number }
  const redraw = jest
    .spyOn(
      Label2dCanvas.prototype as unknown as { updateViewport: () => void },
      "updateViewport"
    )
    .mockImplementation(() => {})
  try {
    const at = (scale: number): unknown => {
      canvas.displayToImageRatio = scale
      setMeasureMode(false)
      setMeasureMode(true)
      return (
        canvasRef.current as unknown as {
          measurePoint: (p: unknown, alt: boolean) => unknown
        }
      ).measurePoint({ x: 300, y: 205 }, false)
    }
    // 5 image px are 5 screen px at 1x, 10 at 2x (too far), 2.5 at 0.5x
    expect(at(1)).toEqual({ x: 300, y: 200 })
    expect(at(2)).toEqual({ x: 300, y: 205 })
    expect(at(0.5)).toEqual({ x: 300, y: 200 })
  } finally {
    redraw.mockRestore()
  }
})
