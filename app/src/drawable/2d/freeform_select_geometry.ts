import { IdType, PathPointType } from "../../types/state"
import { curveGroupIndices } from "./curve_groups"

/** A 2D point in the image frame. */
export interface Pt {
  x: number
  y: number
}

/** A polyline/polygon reduced to its vertices for lasso hit-testing. */
export interface LassoLine {
  /** the label id */
  id: IdType
  /** the line's vertices in the image frame (order matters) */
  pts: Pt[]
  /** whether the line's own path closes (polygon) */
  closed: boolean
  /**
   * the point type of each vertex (LINE anchor or CURVE control point). Only
   * the crossing test reads it, to follow curves rather than their control
   * points; absent means every point is a plain vertex.
   */
  types?: PathPointType[]
}

/**
 * How a rectangle selects. "window": only lines completely inside (as the
 * lasso). "crossing": every line the rectangle touches or encloses.
 */
export type RectSelectKind = "window" | "crossing"

/**
 * Pick window or crossing from the two rectangle corners in SCREEN position,
 * as AutoCAD does: second corner left of the first = crossing, otherwise
 * window. Screen (not image) position matters because the view can be
 * rotated.
 *
 * @param firstScreen the first corner on screen
 * @param secondScreen the second corner on screen
 */
export function rectSelectKind(
  firstScreen: Pt,
  secondScreen: Pt
): RectSelectKind {
  return secondScreen.x < firstScreen.x ? "crossing" : "window"
}

/** Samples per bezier when a curve is followed for the crossing test. */
const CURVE_SAMPLES = 16

/**
 * A point on a cubic bezier.
 *
 * @param a start anchor
 * @param c1 first control point
 * @param c2 second control point
 * @param b end anchor
 * @param t curve parameter, 0..1
 */
function cubicAt(a: Pt, c1: Pt, c2: Pt, b: Pt, t: number): Pt {
  const u = 1 - t
  const w0 = u * u * u
  const w1 = 3 * u * u * t
  const w2 = 3 * u * t * t
  const w3 = t * t * t
  return {
    x: w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x,
    y: w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y
  }
}

/**
 * The line as drawn, as a plain open point chain: straight spans as they are,
 * each bezier (LINE, CURVE, CURVE, LINE) sampled along the curve, and for a
 * closed line the closing span appended so the chain ends at its start.
 *
 * @param line the candidate line
 */
export function flattenLine(line: LassoLine): Pt[] {
  const n = line.pts.length
  if (line.types === undefined || line.types.length !== n || n < 4) {
    const out = line.pts.map((p) => ({ x: p.x, y: p.y }))
    if (line.closed && n > 1) {
      out.push({ x: line.pts[0].x, y: line.pts[0].y })
    }
    return out
  }
  const groups = curveGroupIndices(line.types, line.closed)
  const groupAt = new Map<number, number[]>()
  for (const g of groups) {
    groupAt.set(g[0], g)
  }
  const anchors: number[] = []
  for (let i = 0; i < n; i++) {
    if (line.types[i] !== PathPointType.CURVE) {
      anchors.push(i)
    }
  }
  if (anchors.length === 0) {
    return line.pts.map((p) => ({ x: p.x, y: p.y }))
  }
  const out: Pt[] = [{ x: line.pts[anchors[0]].x, y: line.pts[anchors[0]].y }]
  const spanCount = line.closed ? anchors.length : anchors.length - 1
  for (let k = 0; k < spanCount; k++) {
    const from = anchors[k]
    const to = anchors[(k + 1) % anchors.length]
    const g = groupAt.get(from)
    if (g !== undefined && g[3] === to) {
      const a = line.pts[g[0]]
      const c1 = line.pts[g[1]]
      const c2 = line.pts[g[2]]
      const b = line.pts[g[3]]
      for (let s = 1; s <= CURVE_SAMPLES; s++) {
        out.push(cubicAt(a, c1, c2, b, s / CURVE_SAMPLES))
      }
    } else {
      out.push({ x: line.pts[to].x, y: line.pts[to].y })
    }
  }
  return out
}

/**
 * Crossing test: true if any part of the line, as drawn, is inside the region
 * or touches its boundary. A line completely inside counts too, so a crossing
 * always takes everything a window would.
 *
 * @param line the candidate line
 * @param region the region vertices (implicitly closed)
 */
export function lineCrossesRegion(line: LassoLine, region: Pt[]): boolean {
  if (region.length < 3 || line.pts.length === 0) {
    return false
  }
  const chain = flattenLine(line)
  for (const p of chain) {
    if (pointInPolygon(p, region)) {
      return true
    }
  }
  for (let i = 0; i + 1 < chain.length; i++) {
    for (let j = 0; j < region.length; j++) {
      if (
        segmentsIntersect(
          chain[i],
          chain[i + 1],
          region[j],
          region[(j + 1) % region.length]
        )
      ) {
        return true
      }
    }
  }
  return false
}

/**
 * Point-in-polygon test by ray casting (even-odd rule). A point exactly on an
 * edge is ambiguous, which is harmless here: a line touching the lasso
 * boundary is rejected by the edge test in lineHitsLasso anyway.
 *
 * @param pt the query point
 * @param polygon the polygon vertices (implicitly closed)
 */
export function pointInPolygon(pt: Pt, polygon: Pt[]): boolean {
  let inside = false
  const n = polygon.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    const crosses =
      a.y > pt.y !== b.y > pt.y &&
      pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x
    if (crosses) {
      inside = !inside
    }
  }
  return inside
}

/**
 * Orientation of the ordered triplet (p, q, r):
 * 0 collinear, 1 clockwise, 2 counter-clockwise.
 *
 * @param p first point
 * @param q second point
 * @param r third point
 */
function orientation(p: Pt, q: Pt, r: Pt): number {
  const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y)
  if (val === 0) {
    return 0
  }
  return val > 0 ? 1 : 2
}

/**
 * Whether q lies on segment pr, assuming p, q, r are collinear.
 *
 * @param p segment start
 * @param q query point
 * @param r segment end
 */
function onSegment(p: Pt, q: Pt, r: Pt): boolean {
  return (
    q.x <= Math.max(p.x, r.x) &&
    q.x >= Math.min(p.x, r.x) &&
    q.y <= Math.max(p.y, r.y) &&
    q.y >= Math.min(p.y, r.y)
  )
}

/**
 * Whether segment ab intersects segment cd (including collinear touching).
 *
 * @param a first endpoint of segment 1
 * @param b second endpoint of segment 1
 * @param c first endpoint of segment 2
 * @param d second endpoint of segment 2
 */
export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)
  if (o1 !== o2 && o3 !== o4) {
    return true
  }
  if (o1 === 0 && onSegment(a, c, b)) {
    return true
  }
  if (o2 === 0 && onSegment(a, d, b)) {
    return true
  }
  if (o3 === 0 && onSegment(c, a, d)) {
    return true
  }
  if (o4 === 0 && onSegment(c, b, d)) {
    return true
  }
  return false
}

/**
 * Enclosure test: true only if the line lies COMPLETELY inside the lasso —
 * every vertex is inside AND no line segment crosses (or touches) any lasso
 * edge. The edge check matters for concave lassos, where a segment can leave
 * and re-enter the region even though both of its endpoints are inside.
 *
 * @param line the candidate line
 * @param lasso the lasso polygon vertices (implicitly closed)
 */
export function lineHitsLasso(line: LassoLine, lasso: Pt[]): boolean {
  if (lasso.length < 3 || line.pts.length === 0) {
    return false
  }
  for (const p of line.pts) {
    if (!pointInPolygon(p, lasso)) {
      return false
    }
  }
  const segCount = line.closed ? line.pts.length : line.pts.length - 1
  for (let i = 0; i < segCount; i++) {
    const a = line.pts[i]
    const b = line.pts[(i + 1) % line.pts.length]
    for (let j = 0; j < lasso.length; j++) {
      const c = lasso[j]
      const d = lasso[(j + 1) % lasso.length]
      if (segmentsIntersect(a, b, c, d)) {
        return false
      }
    }
  }
  return true
}

/**
 * The ids of every line completely enclosed by the lasso (window, the default)
 * or, for a crossing, every line the region touches.
 *
 * @param lines the candidate lines
 * @param lasso the lasso polygon vertices
 * @param kind window (enclosed only) or crossing (touching)
 */
export function findLassoHits(
  lines: LassoLine[],
  lasso: Pt[],
  kind: RectSelectKind = "window"
): IdType[] {
  const hits: IdType[] = []
  for (const line of lines) {
    const hit =
      kind === "crossing"
        ? lineCrossesRegion(line, lasso)
        : lineHitsLasso(line, lasso)
    if (hit) {
      hits.push(line.id)
    }
  }
  return hits
}
