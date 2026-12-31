import {
  closestOnPolyline,
  distance,
  distanceToPolyline,
  flattenPath,
  pathLength,
  SnapLine,
  snapToLines
} from "../../src/drawable/2d/measure_geometry"
import { PathPointType } from "../../src/types/state"

/**
 * An anchor.
 *
 * @param x horizontal coordinate
 * @param y vertical coordinate
 */
function L(x: number, y: number): { x: number; y: number; pointType: string } {
  return { x, y, pointType: PathPointType.LINE }
}

/**
 * A bezier control point.
 *
 * @param x horizontal coordinate
 * @param y vertical coordinate
 */
function C(x: number, y: number): { x: number; y: number; pointType: string } {
  return { x, y, pointType: PathPointType.CURVE }
}

/** Control-point distance for a cubic quarter circle (unit radius). */
const KAPPA = 0.5522847498

describe("measure geometry", () => {
  test("straight distance", () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
  })

  test("length of straight spans", () => {
    expect(pathLength([L(0, 0), L(30, 40), L(30, 0)], false)).toBe(90)
  })

  test("a closed shape counts its closing span", () => {
    const square = [L(0, 0), L(10, 0), L(10, 10), L(0, 10)]
    expect(pathLength(square, false)).toBe(30)
    expect(pathLength(square, true)).toBe(40)
  })

  test("a curve is measured along the curve", () => {
    // quarter circle of radius 100 as one cubic (L C C L): length 50*pi
    const r = 100
    const quarter = [L(r, 0), C(r, KAPPA * r), C(KAPPA * r, r), L(0, r)]
    expect(pathLength(quarter, false)).toBeCloseTo((Math.PI * r) / 2, 1)
    // and longer than its chord
    expect(pathLength(quarter, false)).toBeGreaterThan(Math.SQRT2 * r)
  })

  test("straight runs either side of a curve add up", () => {
    const r = 100
    const pts = [
      L(r, -50),
      L(r, 0),
      C(r, KAPPA * r),
      C(KAPPA * r, r),
      L(0, r),
      L(-50, r)
    ]
    expect(pathLength(pts, false)).toBeCloseTo(100 + (Math.PI * r) / 2, 1)
  })

  test("a closed shape ending in a curve wraps to its first point", () => {
    // circle of radius 100 as four cubics; the last one ends at point 0
    const r = 100
    const k = KAPPA * r
    const circle = [
      L(r, 0),
      C(r, k),
      C(k, r),
      L(0, r),
      C(-k, r),
      C(-r, k),
      L(-r, 0),
      C(-r, -k),
      C(-k, -r),
      L(0, -r),
      C(k, -r),
      C(r, -k)
    ]
    expect(pathLength(circle, true)).toBeCloseTo(2 * Math.PI * r, 0)
    const flat = flattenPath(circle, true)
    expect(flat[flat.length - 1]).toEqual({ x: r, y: 0 })
  })

  test("distance from a point to a path", () => {
    const pts = flattenPath([L(0, 0), L(100, 0)], false)
    expect(distanceToPolyline(pts, { x: 50, y: 7 })).toBe(7)
    expect(distanceToPolyline(pts, { x: -3, y: 4 })).toBe(5)
    expect(distanceToPolyline([], { x: 0, y: 0 })).toBe(Infinity)
    expect(distanceToPolyline([{ x: 0, y: 0 }], { x: 3, y: 4 })).toBe(5)
  })

  test("empty and single-point paths", () => {
    expect(pathLength([], false)).toBe(0)
    expect(pathLength([L(5, 5)], true)).toBe(0)
  })
})

/**
 * A straight line to snap to.
 *
 * @param vertices its vertices
 */
function line(...vertices: Array<[number, number]>): SnapLine {
  const points = vertices.map(([x, y]) => ({ x, y }))
  return { pieces: [points], vertices: points }
}

describe("snapping a measured point to the lines", () => {
  test("the nearest point on a line", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 }
    ]
    expect(closestOnPolyline(pts, { x: 40, y: 7 })).toEqual({ x: 40, y: 0 })
    expect(closestOnPolyline(pts, { x: 110, y: 20 })).toEqual({
      x: 100,
      y: 20
    })
    // past the end: the end itself
    expect(closestOnPolyline(pts, { x: -5, y: 3 })).toEqual({ x: 0, y: 0 })
    expect(closestOnPolyline([{ x: 3, y: 4 }], { x: 0, y: 0 })).toEqual({
      x: 3,
      y: 4
    })
    expect(closestOnPolyline([], { x: 0, y: 0 })).toBeNull()
  })

  test("within the radius it lands on the line, outside it stays", () => {
    const lines = [line([0, 0], [1000, 0])]
    expect(snapToLines({ x: 500, y: 6 }, lines, 8)).toEqual({ x: 500, y: 0 })
    expect(snapToLines({ x: 500, y: 8 }, lines, 8)).toEqual({ x: 500, y: 0 })
    expect(snapToLines({ x: 500, y: 8.5 }, lines, 8)).toEqual({
      x: 500,
      y: 8.5
    })
    expect(snapToLines({ x: 5, y: 6 }, [], 8)).toEqual({ x: 5, y: 6 })
  })

  test("a vertex or an end is preferred to the line beside it", () => {
    const lines = [line([0, 0], [300, 0], [300, 200])]
    expect(snapToLines({ x: 297, y: 1 }, lines, 8)).toEqual({ x: 300, y: 0 })
    expect(snapToLines({ x: 2, y: -3 }, lines, 8)).toEqual({ x: 0, y: 0 })
    // beyond the end of the line the end is the nearest point, at full reach
    expect(snapToLines({ x: -6, y: -3 }, lines, 8)).toEqual({ x: 0, y: 0 })
    // too far from the vertex (over half the reach): the line
    expect(snapToLines({ x: 295, y: 1 }, lines, 8)).toEqual({ x: 295, y: 0 })
  })

  test("vertices either side of the clicks do not turn a width askew", () => {
    // 30 px apart, a vertex 7 px left of the click on one, 7 px right on the other
    const lines = [
      line([0, 0], [193, 0], [400, 0]),
      line([0, 30], [207, 30], [400, 30])
    ]
    const first = snapToLines({ x: 200, y: 0 }, lines, 8)
    const second = snapToLines({ x: 200, y: 30 }, lines, 8)
    expect(distance(first, second)).toBe(30)
  })

  test("of two close lines the nearer one is taken, not the other's vertex", () => {
    const lines = [line([0, 0], [300, 0]), line([150, 5], [300, 5])]
    expect(snapToLines({ x: 151, y: 1 }, lines, 8)).toEqual({ x: 151, y: 0 })
    expect(snapToLines({ x: 151, y: 4 }, lines, 8)).toEqual({ x: 150, y: 5 })
  })

  test("two near-parallel lines read their own distance, whatever the clicks", () => {
    // crosswalk edges 62.5 px apart, the second one 1 degree off
    const slope = Math.tan(Math.PI / 180)
    const lines = [
      line([0, 0], [400, 0]),
      line([0, 62.5], [400, 62.5 + 400 * slope])
    ]
    const widths = [-6, -2, 0, 3, 7].map((off) => {
      const first = snapToLines({ x: 200, y: off }, lines, 8)
      const y = 62.5 + 200 * slope
      const second = snapToLines({ x: 200, y: y - off }, lines, 8)
      expect(first).toEqual({ x: 200, y: 0 })
      // the second point is on the second line
      expect(second.y).toBeCloseTo(62.5 + second.x * slope, 9)
      return distance(first, second)
    })
    // the clicks were up to 14 px off in all; the readings agree to 0.02 px
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.02)
    expect(widths[2]).toBeCloseTo(62.5 + 200 * slope, 9)
  })
})
