/**
 * The measure tool's line pick: the visible line nearest a click, and its
 * length along the line.
 *
 * Scans every visible polyline as the straighten and cut tools do, so thin
 * lines are easy to hit without depending on the control-canvas hit test.
 * Read only: no label is changed and nothing reaches the undo stack.
 */

import { getMeasuredLine, MeasuredLine } from "../../common/measure_state"
import { getState } from "../../common/session"
import { LabelTypeName } from "../../const/common"
import { getShapes } from "../../functional/state_util"
import { IdType, PathPoint2DType, PathPointType } from "../../types/state"
import {
  distanceToPolyline,
  flattenPath,
  MeasurePt,
  polylineLength
} from "./measure_geometry"
import { CutVisibilityFilter } from "./polyline_cut"

/**
 * The curve pieces of a stored path, each flattened (the curves-only view
 * draws only these).
 *
 * @param stored the stored path points
 * @param closed whether the shape is closed
 */
function curvePieces(
  stored: readonly PathPoint2DType[],
  closed: boolean
): MeasurePt[][] {
  const n = stored.length
  const pieces: MeasurePt[][] = []
  for (let i = 1; i < n; i++) {
    if (stored[i].pointType !== PathPointType.CURVE) {
      continue
    }
    if (!closed && i + 2 >= n) {
      break
    }
    const piece = [
      stored[i - 1],
      stored[i],
      stored[(i + 1) % n],
      stored[(i + 2) % n]
    ]
    pieces.push(flattenPath(piece, false))
    i += 2
  }
  return pieces
}

/**
 * A line as it stands now, as the measure tool shows it: its path and length.
 * Null when the label is gone or is not a line.
 *
 * @param labelId the line
 */
export function measuredLineNow(labelId: IdType): MeasuredLine | null {
  const state = getState()
  const itemIndex = state.user.select.item
  const label = state.task.items[itemIndex]?.labels[labelId]
  if (
    label === undefined ||
    (label.type !== LabelTypeName.POLYLINE_2D &&
      label.type !== LabelTypeName.POLYGON_2D)
  ) {
    return null
  }
  const stored = getShapes(state, itemIndex, labelId) as PathPoint2DType[]
  if (stored.length < 2) {
    return null
  }
  const closed =
    label.type === LabelTypeName.POLYGON_2D || label.closed === true
  const path = flattenPath(stored, closed)
  return { labelId, lengthPx: polylineLength(path), path }
}

/**
 * The line picked for its length, read from the lines as they stand now (an
 * undo, a redo or a sync after the click shows in the highlight and the
 * readout). Null when none is picked or it is gone.
 */
export function currentMeasuredLine(): MeasuredLine | null {
  const picked = getMeasuredLine()
  return picked === null ? null : measuredLineNow(picked.labelId)
}

/**
 * The visible line nearest the click, within `radius`, with its length.
 *
 * @param click the click (image frame)
 * @param click.x click x (image px)
 * @param click.y click y (image px)
 * @param radius max click-to-line distance (image px)
 * @param visibility the viewer's visibility filter; hidden lines are skipped
 * @param curvesOnly the curves-only view: only the curve pieces are drawn,
 * so only they can be clicked (a line with none is not measured)
 * @returns the line, or null when no line is that close
 */
export function findMeasuredLine(
  click: { x: number; y: number },
  radius: number,
  visibility?: CutVisibilityFilter,
  curvesOnly: boolean = false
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
    const d = curvesOnly
      ? Math.min(
          Infinity,
          ...curvePieces(stored, closed).map((piece) =>
            distanceToPolyline(piece, click)
          )
        )
      : distanceToPolyline(path, click)
    if (d <= bestDistance) {
      bestDistance = d
      best = { labelId, lengthPx: polylineLength(path), path }
    }
  }
  return best
}
