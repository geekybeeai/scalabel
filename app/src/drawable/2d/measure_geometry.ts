/**
 * Geometry for the measure tool: the straight distance between two picks, and
 * the length along a polyline (curves included).
 *
 * A polyline is a list of anchors (LINE points) and bezier control pairs
 * (CURVE points), walked exactly as `Polygon2D` draws it: a CURVE point starts
 * a cubic through it, the next point and the one after (wrapping to the first
 * point on a closed shape); a LINE point is a straight span; a closed shape
 * then returns to its first point.
 *
 * Pure geometry: no Session or DOM imports. All coordinates are in the
 * original image frame (image pixels).
 */

import { PathPointType } from "../../types/state"

/** A point in the image frame. */
export interface MeasurePt {
  /** x (image px) */
  x: number
  /** y (image px) */
  y: number
}

/** A path point as stored: position plus its type (anchor or control). */
export interface MeasurePathPt extends MeasurePt {
  /** LINE (anchor) or CURVE (bezier control point) */
  pointType: string
}

/**
 * Straight pieces a cubic is cut into. A drawn line's curves are at most a few
 * hundred pixels long; at 64 pieces the length is short by well under 0.01 %.
 */
export const CUBIC_STEPS = 64

/**
 * Straight distance between two points.
 *
 * @param a first point
 * @param b second point
 */
export function distance(a: MeasurePt, b: MeasurePt): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/**
 * Point at `t` on a cubic bezier.
 *
 * @param p0 start anchor
 * @param p1 first control point
 * @param p2 second control point
 * @param p3 end anchor
 * @param t parameter in [0, 1]
 */
function cubicAt(
  p0: MeasurePt,
  p1: MeasurePt,
  p2: MeasurePt,
  p3: MeasurePt,
  t: number
): MeasurePt {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y
  }
}

/**
 * The path as a list of points joined by straight pieces: straight spans
 * as they are, each cubic cut into `steps` pieces. A closed shape ends back at
 * its first point.
 *
 * @param points the stored path points
 * @param closed whether the shape is closed
 * @param steps straight pieces per cubic
 */
export function flattenPath(
  points: readonly MeasurePathPt[],
  closed: boolean,
  steps: number = CUBIC_STEPS
): MeasurePt[] {
  const n = points.length
  if (n === 0) {
    return []
  }
  const out: MeasurePt[] = [{ x: points[0].x, y: points[0].y }]
  let current: MeasurePt = points[0]
  for (let i = 1; i < n; i++) {
    const p = points[i]
    if (p.pointType === PathPointType.CURVE) {
      const c2 = points[(i + 1) % n]
      const end = points[(i + 2) % n]
      for (let k = 1; k <= steps; k++) {
        out.push(cubicAt(current, p, c2, end, k / steps))
      }
      current = end
      i += 2
    } else if (p.pointType === PathPointType.LINE) {
      out.push({ x: p.x, y: p.y })
      current = p
    }
  }
  if (closed && n > 1) {
    out.push({ x: points[0].x, y: points[0].y })
  }
  return out
}

/**
 * Length of a list of points joined by straight pieces.
 *
 * @param pts the points
 */
export function polylineLength(pts: readonly MeasurePt[]): number {
  let total = 0
  for (let i = 1; i < pts.length; i++) {
    total += distance(pts[i - 1], pts[i])
  }
  return total
}

/**
 * Length along a stored path, curves included (image px).
 *
 * @param points the stored path points
 * @param closed whether the shape is closed (the closing span counts)
 */
export function pathLength(
  points: readonly MeasurePathPt[],
  closed: boolean
): number {
  return polylineLength(flattenPath(points, closed))
}

/**
 * The point nearest to `p` on a list of points joined by straight pieces, or
 * null when the list is empty.
 *
 * @param pts the points (a single point counts as itself)
 * @param p the point
 */
export function closestOnPolyline(
  pts: readonly MeasurePt[],
  p: MeasurePt
): MeasurePt | null {
  if (pts.length === 0) {
    return null
  }
  let best: MeasurePt = { x: pts[0].x, y: pts[0].y }
  let bestDistance = distance(best, p)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const t =
      len2 === 0
        ? 0
        : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
    const on = { x: a.x + t * dx, y: a.y + t * dy }
    const d = distance(on, p)
    if (d < bestDistance) {
      best = on
      bestDistance = d
    }
  }
  return best
}

/**
 * Shortest distance from a point to a list of points joined by straight pieces.
 *
 * @param pts the points (a single point counts as itself)
 * @param p the point
 */
export function distanceToPolyline(
  pts: readonly MeasurePt[],
  p: MeasurePt
): number {
  const on = closestOnPolyline(pts, p)
  return on === null ? Infinity : distance(on, p)
}

/** A line as drawn, for a measured point to snap to. */
export interface SnapLine {
  /** its drawn pieces, each a list of points joined by straight pieces */
  pieces: MeasurePt[][]
  /** its vertices and ends (no bezier control points) */
  vertices: MeasurePt[]
}

/**
 * How far a vertex or end pulls a point along its line, as a share of the snap
 * radius. Less than the line's own reach: a click right on a line stays where
 * it is along it, so a width between two lines is not measured askew.
 */
export const VERTEX_REACH = 0.5

/**
 * Where a measured point lands: on the nearest line within `radius`, at that
 * line's nearest vertex or end when one is within `VERTEX_REACH` of it, else at
 * the nearest point along it. A point with no line that close stays where it
 * is.
 *
 * The nearest line is chosen first, so a click on one line of a close pair is
 * never pulled over to a vertex of the other.
 *
 * @param p the point
 * @param lines the lines it may snap to
 * @param radius longest move, in the unit of the points
 */
export function snapToLines(
  p: MeasurePt,
  lines: readonly SnapLine[],
  radius: number
): MeasurePt {
  let on: MeasurePt | null = null
  let line: SnapLine | null = null
  let bestDistance = radius
  for (const candidate of lines) {
    for (const piece of candidate.pieces) {
      const closest = closestOnPolyline(piece, p)
      if (closest === null) {
        continue
      }
      const d = distance(closest, p)
      if (d < bestDistance || (d === bestDistance && on === null)) {
        on = closest
        line = candidate
        bestDistance = d
      }
    }
  }
  if (on === null || line === null) {
    return { x: p.x, y: p.y }
  }
  let nearest = radius * VERTEX_REACH
  for (const vertex of line.vertices) {
    const d = distance(vertex, p)
    if (d <= nearest) {
      on = { x: vertex.x, y: vertex.y }
      nearest = d
    }
  }
  return on
}
