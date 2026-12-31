/**
 * The measure tool's picks: the visible line nearest a click with its length
 * along the line, and the point of a line a click or the cursor snaps to.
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
  polylineLength,
  SnapLine,
  snapToLines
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

/** A line on screen, as the measure tool reads it. */
interface VisibleLine {
  /** the label */
  labelId: IdType
  /** its stored path points */
  stored: PathPoint2DType[]
  /** whether its shape is closed */
  closed: boolean
}

/**
 * The lines on screen: polylines and polygons whose type and category are not
 * hidden. As the canvas draws them (`Label2DList.isDisplayed`), a selected line
 * stays on screen when the labels or its type are hidden.
 *
 * @param visibility the viewer's visibility filter
 */
function visibleLines(visibility?: CutVisibilityFilter): VisibleLine[] {
  const state = getState()
  const itemIndex = state.user.select.item
  const item = state.task.items[itemIndex]
  if (item === undefined) {
    return []
  }
  const selected = state.user.select.labels[itemIndex] ?? []
  const lines: VisibleLine[] = []
  for (const labelId of Object.keys(item.labels)) {
    const label = item.labels[labelId]
    if (
      label.type !== LabelTypeName.POLYLINE_2D &&
      label.type !== LabelTypeName.POLYGON_2D
    ) {
      continue
    }
    if (
      visibility !== undefined &&
      (visibility.hideLabels ||
        visibility.hiddenLabelTypes.includes(label.type)) &&
      !selected.includes(labelId)
    ) {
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
    lines.push({ labelId, stored, closed })
  }
  return lines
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
  let best: MeasuredLine | null = null
  let bestDistance = radius
  for (const { labelId, stored, closed } of visibleLines(visibility)) {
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

/**
 * Whether a point is within `radius` of the box around a path's points. Curves
 * stay inside the box of their control points, so a line this turns down has
 * nothing that close.
 *
 * @param stored the stored path points
 * @param p the point
 * @param radius the distance
 */
function nearBox(
  stored: readonly PathPoint2DType[],
  p: MeasurePt,
  radius: number
): boolean {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y } of stored) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return (
    p.x >= left - radius &&
    p.x <= right + radius &&
    p.y >= top - radius &&
    p.y <= bottom + radius
  )
}

/**
 * Where a point of the two-point distance lands: on the nearest visible line,
 * preferring that line's vertex or end, when it is within `radius`; else where
 * it was put. The distance between two snapped points is then the lines' own,
 * not the clicks'.
 *
 * @param p the click or the cursor (image frame)
 * @param radius longest move (image px)
 * @param visibility the viewer's visibility filter; hidden lines are skipped
 * @param curvesOnly the curves-only view: only the drawn curve pieces count
 */
export function snapMeasurePoint(
  p: MeasurePt,
  radius: number,
  visibility?: CutVisibilityFilter,
  curvesOnly: boolean = false
): MeasurePt {
  const lines: SnapLine[] = []
  for (const { stored, closed } of visibleLines(visibility)) {
    if (!nearBox(stored, p, radius)) {
      continue
    }
    const pieces = curvesOnly
      ? curvePieces(stored, closed)
      : [flattenPath(stored, closed)]
    const vertices = curvesOnly
      ? pieces
          .map((piece) => piece[0])
          .concat(pieces.map((piece) => piece[piece.length - 1]))
      : stored.filter(({ pointType }) => pointType === PathPointType.LINE)
    lines.push({ pieces, vertices })
  }
  return snapToLines(p, lines, radius)
}
