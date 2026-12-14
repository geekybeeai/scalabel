/**
 * The measure tool's line pick: the visible line nearest a click, and its
 * length along the line.
 *
 * Scans every visible polyline as the straighten and cut tools do, so thin
 * lines are easy to hit without depending on the control-canvas hit test.
 * Read only: no label is changed and nothing reaches the undo stack.
 */

import { getState } from "../../common/session"
import { MeasuredLine } from "../../common/measure_state"
import { LabelTypeName } from "../../const/common"
import { getShapes } from "../../functional/state_util"
import { PathPoint2DType } from "../../types/state"
import {
  distanceToPolyline,
  flattenPath,
  polylineLength
} from "./measure_geometry"
import { CutVisibilityFilter } from "./polyline_cut"

/**
 * The visible line nearest the click, within `radius`, with its length.
 *
 * @param click the click (image frame)
 * @param click.x click x (image px)
 * @param click.y click y (image px)
 * @param radius max click-to-line distance (image px)
 * @param visibility the viewer's visibility filter; hidden lines are skipped
 * @returns the line, or null when no line is that close
 */
export function findMeasuredLine(
  click: { x: number; y: number },
  radius: number,
  visibility?: CutVisibilityFilter
): MeasuredLine | null {
  if (visibility?.hideLabels === true) {
    return null
  }
  const state = getState()
  const itemIndex = state.user.select.item
  const item = state.task.items[itemIndex]
  if (item === undefined) {
    return null
  }
  let best: MeasuredLine | null = null
  let bestDistance = radius
  for (const labelId of Object.keys(item.labels)) {
    const label = item.labels[labelId]
    if (
      label.type !== LabelTypeName.POLYLINE_2D &&
      label.type !== LabelTypeName.POLYGON_2D
    ) {
      continue
    }
    if (visibility?.hiddenLabelTypes.includes(label.type) === true) {
      continue
    }
    if (visibility?.hiddenCategories.includes(label.category[0]) === true) {
      continue
    }
    const stored = getShapes(state, itemIndex, labelId) as PathPoint2DType[]
    if (stored.length < 2) {
      continue
    }
    const closed =
      label.type === LabelTypeName.POLYGON_2D || label.closed === true
    const path = flattenPath(stored, closed)
    const d = distanceToPolyline(path, click)
    if (d <= bestDistance) {
      bestDistance = d
      best = { labelId, lengthPx: polylineLength(path), path }
    }
  }
  return best
}
