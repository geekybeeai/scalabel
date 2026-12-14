import {
  distance,
  distanceToPolyline,
  flattenPath,
  pathLength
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
