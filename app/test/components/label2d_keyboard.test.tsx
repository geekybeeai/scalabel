import * as React from "react"

import * as action from "../../src/action/common"
import {
  KEY_ARM_WINDOW_MS,
  resetHeldKeys
} from "../../src/common/keyboard_state"
import Session, { dispatch, getState } from "../../src/common/session"
import { Label2dCanvas } from "../../src/components/label2d_canvas"
import { Label2DList } from "../../src/drawable/2d/label2d_list"
import { getShapes } from "../../src/functional/state_util"
import { testJson } from "../test_states/test_image_objects"
import { LabelCollector } from "../util/label_collector"
import {
  drawPolygon,
  keyDown,
  keyUp,
  mouseMoveClick,
  setUpLabel2dCanvas
} from "./canvas_util"
import { setupTestStore } from "./util"

const canvasRef = React.createRef<Label2dCanvas>()
let unsubscribe: () => void

beforeEach(() => {
  resetHeldKeys()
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
})

afterEach(() => {
  unsubscribe()
  resetHeldKeys()
})

test("a click after Shift+D and its arm window preserves the vertex", () => {
  dispatch(action.changeSelect({ labelType: 1 }))
  const canvas = canvasRef.current as Label2dCanvas
  const labelIds = new LabelCollector(getState)
  drawPolygon(canvas, [
    [120, 120],
    [210, 210],
    [310, 260],
    [410, 210],
    [210, 110]
  ])
  labelIds.collect()
  const vertices = getShapes(getState(), 0, labelIds[0])
  expect(vertices).toHaveLength(5)

  const pressedAt = Date.now()
  const now = jest.spyOn(Date, "now").mockReturnValue(pressedAt)
  try {
    keyDown(canvas, "Shift")
    canvas.onKeyDown(
      new KeyboardEvent("keydown", { key: "D", code: "KeyD", shiftKey: true })
    )
    keyUp(canvas, "Shift")
    canvas.onKeyUp(new KeyboardEvent("keyup", { key: "d", code: "KeyD" }))
    now.mockReturnValue(pressedAt + KEY_ARM_WINDOW_MS + 1)

    mouseMoveClick(canvas, 210, 210)

    expect(getShapes(getState(), 0, labelIds[0])).toEqual(vertices)
  } finally {
    now.mockRestore()
  }
})

test("a key released while the canvas is frozen no longer blocks D", () => {
  dispatch(action.changeSelect({ labelType: 3 }))
  const canvas = canvasRef.current as Label2dCanvas
  mouseMoveClick(canvas, 120, 120)
  mouseMoveClick(canvas, 210, 210)
  mouseMoveClick(canvas, 310, 260)
  expect(Session.label2dList.isDrawingInProgress()).toBe(true)
  const drawing = Session.label2dList.selectedLabels[0]
  expect(drawing.shapes()).toHaveLength(3)

  const frozen = jest.spyOn(canvas, "checkFreeze")
  try {
    keyDown(canvas, "q")
    frozen.mockReturnValue(true)
    keyUp(canvas, "q")
    frozen.mockReturnValue(false)
    keyDown(canvas, "d")
    keyUp(canvas, "d")

    expect(drawing.shapes()).toMatchObject([
      { x: 120, y: 120 },
      { x: 210, y: 210 }
    ])
  } finally {
    frozen.mockRestore()
    Session.label2dList.cancelDrawing()
  }
})
