/**
 * Edits on the whole marked set (the lines Ctrl+clicked, lassoed or boxed):
 * set the line type (category) of all of them, and move or copy all of them
 * together. Each action is ONE step on the editor's own undo stack
 * (`drawHistory.recordGroup`).
 *
 * The edits travel as the same redux actions the one-line tools already send
 * (CHANGE_LABELS for the line type, delete + add for a move, add for a copy),
 * so the saved file is written exactly as for those tools.
 */

import _ from "lodash"

import { alert } from "../../common/alert"
import { Severity } from "../../types/common"

import {
  addLabel,
  changeLabelsProps,
  deleteLabel,
  makeSequential
} from "../../action/common"
import { selectLabels } from "../../action/select"
import {
  drawHistory,
  GroupEntry,
  LineSnapshot
} from "../../common/draw_history"
import { GrabMode, GrabState } from "../../common/grab_move_state"
import {
  clearMarked,
  getMarked,
  markLabels
} from "../../common/multi_delete_state"
import Session, { dispatch, getState } from "../../common/session"
import { uid } from "../../common/uid"
import { LabelTypeName } from "../../const/common"
import { getShapes } from "../../functional/state_util"
import { makePathPoint2D } from "../../functional/states"
import { IdType, LabelType, PathPoint2DType, State } from "../../types/state"

/**
 * The marked ids that are still polylines/polygons of the given item, in
 * marking order. Stale ids (a line deleted or undone since it was marked) are
 * left out.
 *
 * @param state the current state
 * @param itemIndex the item to look in
 */
export function markedLineIds(state: State, itemIndex: number): IdType[] {
  const item = state.task.items[itemIndex]
  if (item === undefined) {
    return []
  }
  return getMarked().filter((id) => {
    const label = item.labels[id]
    return (
      label !== undefined &&
      (label.type === LabelTypeName.POLYLINE_2D ||
        label.type === LabelTypeName.POLYGON_2D)
    )
  })
}

/**
 * Snapshot one line from a state.
 *
 * @param state the state to read
 * @param itemIndex the item
 * @param labelId the line
 */
function snapshot(
  state: State,
  itemIndex: number,
  labelId: IdType
): LineSnapshot | null {
  const label = state.task.items[itemIndex]?.labels[labelId]
  if (label === undefined) {
    return null
  }
  return {
    label: _.cloneDeep(label),
    shapes: _.cloneDeep(getShapes(state, itemIndex, labelId))
  }
}

/** Clear the redux selection so no stale selected drawable survives. */
function deselectAll(): void {
  const state = getState()
  dispatch(
    selectLabels(
      {},
      -1,
      [],
      state.user.select.category,
      state.user.select.attributes
    )
  )
  Session.label2dList.selectedLabels.length = 0
}

/**
 * Set the line type (category) of every marked line, as ONE undo step. Lines
 * already of that type are left alone. The marks stay, so the set can be
 * moved, copied or deleted next.
 *
 * @param categoryIndex the category index (as in the sidebar)
 * @returns how many lines changed (0: nothing marked, or all already that type)
 */
export function setMarkedCategory(categoryIndex: number): number {
  const state = getState()
  if (state.task.config.tracking) {
    return 0
  }
  const itemIndex = state.user.select.item
  const item = state.task.items[itemIndex]
  if (item === undefined) {
    return 0
  }
  const ids = markedLineIds(state, itemIndex).filter((id) => {
    const category = item.labels[id].category
    return !(category.length === 1 && category[0] === categoryIndex)
  })
  if (ids.length === 0) {
    return 0
  }
  const before = ids.map((id) => snapshot(state, itemIndex, id))
  // The same CHANGE_LABELS action the sidebar sends for a selected line.
  dispatch(
    changeLabelsProps(
      [itemIndex],
      [ids],
      [ids.map(() => ({ category: [categoryIndex] }))]
    )
  )
  const committed = getState()
  const entries: GroupEntry[] = ids.map((id, k) => ({
    labelId: id,
    before: before[k],
    after: snapshot(committed, itemIndex, id)
  }))
  drawHistory.recordGroup(itemIndex, entries)
  return ids.length
}

/**
 * Set the line type of every marked line (one undo step) and tell the user.
 *
 * @param categoryIndex the category index
 * @param displayName the category name as the sidebar shows it
 * @returns how many lines changed
 */
export function applyCategoryToMarked(
  categoryIndex: number,
  displayName: string
): number {
  const changed = setMarkedCategory(categoryIndex)
  if (changed > 0) {
    alert(
      Severity.INFO,
      `${changed} marked line${changed === 1 ? "" : "s"} set to ` +
        `${displayName}. Ctrl+Z undoes it; Esc clears the marks.`
    )
  }
  return changed
}

/** Outcome of dropping the carried marked set. */
export type GroupGrabOutcome = "moved" | "copied" | "miss"

/**
 * Write a dropped marked set to redux, as ONE undo step.
 *
 * MOVE replaces each line in place (same id, shifted points), exactly as the
 * one-line W does; the marks stay on the moved lines. COPY adds a shifted
 * copy of each line under a new id, as the one-line E does, and moves the
 * marks onto the copies, so E again copies the copies on (a run of repeats).
 * A zero offset is a no-op for MOVE but still copies for COPY, as for one line.
 *
 * @param grab the finished gesture state (group)
 */
export function commitGroupGrab(grab: GrabState): GroupGrabOutcome {
  const state = getState()
  const { itemIndex, mode, offsetX, offsetY } = grab
  const item = state.task.items[itemIndex]
  if (item === undefined) {
    return "miss"
  }
  const ids = grab.labelIds.filter((id) => item.labels[id] !== undefined)
  if (ids.length === 0) {
    return "miss"
  }
  if (mode === GrabMode.MOVE && offsetX === 0 && offsetY === 0) {
    return "miss"
  }

  const actions = []
  const targets: IdType[] = []
  const befores: Array<LineSnapshot | null> = []
  for (const labelId of ids) {
    const label = item.labels[labelId]
    const stored = getShapes(state, itemIndex, labelId) as PathPoint2DType[]
    const targetId = mode === GrabMode.COPY ? uid() : labelId
    const shapes = stored.map((p) =>
      makePathPoint2D({
        x: p.x + offsetX,
        y: p.y + offsetY,
        pointType: p.pointType,
        label: [targetId]
      })
    )
    const newLabel: LabelType = _.cloneDeep(label)
    newLabel.shapes = shapes.map((s) => s.id)
    newLabel.manual = true
    if (mode === GrabMode.COPY) {
      newLabel.id = targetId
      newLabel.item = itemIndex
      newLabel.track = ""
      newLabel.parent = ""
      newLabel.children = []
      befores.push(null)
    } else {
      befores.push(snapshot(state, itemIndex, labelId))
      actions.push(deleteLabel(itemIndex, labelId))
    }
    actions.push(addLabel(itemIndex, newLabel, shapes))
    targets.push(targetId)
  }

  deselectAll()
  // One sequential action, so the whole set changes in one redux step.
  dispatch(makeSequential(actions))

  const committed = getState()
  const entries: GroupEntry[] = targets.map((id, k) => ({
    labelId: id,
    before: befores[k],
    after: snapshot(committed, itemIndex, id)
  }))
  // A copy moves the marks to the copies; undo puts them back on the
  // originals, redo on the copies again.
  drawHistory.recordGroup(
    itemIndex,
    entries,
    mode === GrabMode.COPY ? { before: ids, after: targets } : undefined
  )

  if (mode === GrabMode.COPY) {
    clearMarked()
    markLabels(targets)
    return "copied"
  }
  return "moved"
}
