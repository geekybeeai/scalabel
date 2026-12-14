import {
  findLassoHits,
  flattenLine,
  LassoLine,
  lineCrossesRegion,
  Pt,
  rectSelectKind
} from "../../src/drawable/2d/freeform_select_geometry"
import { PathPointType } from "../../src/types/state"

/**
 * An axis-aligned rectangle as four corners (first corner first).
 *
 * @param x0 first corner x
 * @param y0 first corner y
 * @param x1 opposite corner x
 * @param y1 opposite corner y
 */
function rect(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 }
  ]
}

/**
 * A straight polyline.
 *
 * @param id the label id
 * @param pts [x, y] pairs
 * @param closed whether it closes
 */
function line(id: string, pts: number[][], closed = false): LassoLine {
  return { id, pts: pts.map(([x, y]) => ({ x, y })), closed }
}

// One bezier: anchors (0,0) and (100,0), controls (0,80) and (100,80). The
// curve peaks at y = 60 at x = 50; the control polygon runs along y = 80.
const ARCH: LassoLine = {
  id: "arch",
  pts: [
    { x: 0, y: 0 },
    { x: 0, y: 80 },
    { x: 100, y: 80 },
    { x: 100, y: 0 }
  ],
  closed: false,
  types: [
    PathPointType.LINE,
    PathPointType.CURVE,
    PathPointType.CURVE,
    PathPointType.LINE
  ]
}

describe("rectSelectKind", () => {
  test("second corner left of the first on screen = crossing", () => {
    expect(rectSelectKind({ x: 100, y: 0 }, { x: 20, y: 50 })).toBe("crossing")
    expect(rectSelectKind({ x: 100, y: 50 }, { x: 20, y: 0 })).toBe("crossing")
  })
  test("second corner right of the first = window, as today", () => {
    expect(rectSelectKind({ x: 20, y: 0 }, { x: 100, y: 50 })).toBe("window")
    expect(rectSelectKind({ x: 20, y: 50 }, { x: 100, y: 0 })).toBe("window")
  })
  test("same x = window", () => {
    expect(rectSelectKind({ x: 20, y: 0 }, { x: 20, y: 50 })).toBe("window")
  })
})

describe("lineCrossesRegion", () => {
  const box = rect(0, 0, 50, 50)

  test("a line passing through the box (no vertex inside) is taken", () => {
    expect(
      lineCrossesRegion(
        line("through", [
          [-10, 25],
          [100, 25]
        ]),
        box
      )
    ).toBe(true)
  })
  test("a line with one end inside is taken", () => {
    expect(
      lineCrossesRegion(
        line("end", [
          [25, 25],
          [200, 200]
        ]),
        box
      )
    ).toBe(true)
  })
  test("a line completely inside is taken", () => {
    expect(
      lineCrossesRegion(
        line("in", [
          [10, 10],
          [20, 20]
        ]),
        box
      )
    ).toBe(true)
  })
  test("a line outside is not taken", () => {
    expect(
      lineCrossesRegion(
        line("out", [
          [60, 0],
          [60, 100]
        ]),
        box
      )
    ).toBe(false)
  })
  test("a closed outline around the box, not touching it, is not taken", () => {
    expect(
      lineCrossesRegion(
        line(
          "ring",
          [
            [-20, -20],
            [80, -20],
            [80, 80],
            [-20, 80]
          ],
          true
        ),
        box
      )
    ).toBe(false)
  })
  test("the closing side of a closed outline counts", () => {
    // Open, the three sides miss the box; closed, the side back to the start
    // runs through it.
    const pts = [
      [-10, 25],
      [-10, 100],
      [100, 100],
      [100, 25]
    ]
    expect(lineCrossesRegion(line("open", pts, false), box)).toBe(false)
    expect(lineCrossesRegion(line("closed", pts, true), box)).toBe(true)
  })
  test("a curve is followed, not its control points (touching)", () => {
    // The curve passes (50, 60); the control polygon stays at y = 80 and the
    // anchors are outside, so only the curve itself can hit this box.
    expect(lineCrossesRegion(ARCH, rect(40, 50, 60, 70))).toBe(true)
  })
  test("a curve is followed, not its control points (missing)", () => {
    // The control polygon crosses this box but the curve stays below y = 60.
    expect(lineCrossesRegion(ARCH, rect(40, 75, 60, 85))).toBe(false)
  })
})

describe("flattenLine", () => {
  test("straight spans stay as they are", () => {
    expect(
      flattenLine(
        line("s", [
          [0, 0],
          [10, 0],
          [10, 10]
        ])
      )
    ).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 }
    ])
  })
  test("a curve is sampled from anchor to anchor", () => {
    const chain = flattenLine(ARCH)
    expect(chain[0]).toEqual({ x: 0, y: 0 })
    expect(chain[chain.length - 1]).toEqual({ x: 100, y: 0 })
    const peak = Math.max(...chain.map((p) => p.y))
    expect(peak).toBeCloseTo(60, 5)
  })
})

describe("findLassoHits with a kind", () => {
  const lines = [
    line("inside", [
      [10, 10],
      [20, 20]
    ]),
    line("crossing", [
      [30, 30],
      [200, 200]
    ]),
    line("outside", [
      [500, 500],
      [600, 600]
    ])
  ]
  const box = rect(0, 0, 50, 50)

  test("window (default) takes enclosed lines only, as before", () => {
    expect(findLassoHits(lines, box)).toEqual(["inside"])
    expect(findLassoHits(lines, box, "window")).toEqual(["inside"])
  })
  test("crossing takes enclosed and touching lines", () => {
    expect(findLassoHits(lines, box, "crossing")).toEqual([
      "inside",
      "crossing"
    ])
  })
})
