import {
  artifactMetresPerPx,
  formatFeet,
  formatPxAsFeet,
  measureReadout,
  METRES_PER_FOOT,
  pxToFeet,
  SCALE_UNKNOWN_TEXT,
  validMetresPerPx
} from "../../src/common/measure_scale"

/** Stage 06's scale at the Richmond sample (lat 37.9564, zoom 20). */
const MPP = 0.05885644145973356

describe("measure scale", () => {
  test("accepts only a usable metres-per-pixel number", () => {
    expect(validMetresPerPx(MPP)).toBe(MPP)
    expect(validMetresPerPx(0)).toBeNull()
    expect(validMetresPerPx(-0.06)).toBeNull()
    expect(validMetresPerPx(NaN)).toBeNull()
    expect(validMetresPerPx(Infinity)).toBeNull()
    expect(validMetresPerPx(1000)).toBeNull()
    expect(validMetresPerPx("0.06")).toBeNull()
    expect(validMetresPerPx(undefined)).toBeNull()
    expect(validMetresPerPx(null)).toBeNull()
  })

  test("reads info.metres_per_px from an artifact, never guesses", () => {
    expect(
      artifactMetresPerPx({ frames: [], info: { metres_per_px: MPP } })
    ).toBe(MPP)
    expect(artifactMetresPerPx({ frames: [] })).toBeNull()
    expect(artifactMetresPerPx({ frames: [], info: {} })).toBeNull()
    expect(artifactMetresPerPx({ frames: [], info: "x" })).toBeNull()
    expect(artifactMetresPerPx({ info: { metres_per_px: "0.06" } })).toBeNull()
    expect(artifactMetresPerPx(null)).toBeNull()
  })

  test("pixels to feet", () => {
    expect(pxToFeet(100, METRES_PER_FOOT)).toBeCloseTo(100, 10)
    // a 12 ft lane (3.6576 m) at the sample's scale is about 62.1 image px
    const lanePx = (12 * METRES_PER_FOOT) / MPP
    expect(lanePx).toBeCloseTo(62.14, 2)
    expect(pxToFeet(lanePx, MPP)).toBeCloseTo(12, 10)
  })

  test("feet with one decimal", () => {
    expect(formatFeet(12)).toBe("12.0 ft")
    expect(formatFeet(12.44)).toBe("12.4 ft")
    expect(formatFeet(12.45001)).toBe("12.5 ft")
    expect(formatFeet(0)).toBe("0.0 ft")
    expect(formatFeet(-0.04)).toBe("0.0 ft")
    expect(formatFeet(1234.56)).toBe("1234.6 ft")
  })

  test("no feet without a scale", () => {
    expect(formatPxAsFeet(62.14, null)).toBeNull()
    expect(formatPxAsFeet(NaN, MPP)).toBeNull()
    expect(formatPxAsFeet((12 * METRES_PER_FOOT) / MPP, MPP)).toBe("12.0 ft")
  })
})

describe("measure readout", () => {
  const lanePx = (12.4 * METRES_PER_FOOT) / MPP

  test("scale unknown whatever is picked", () => {
    for (const mode of ["points", "line"] as const) {
      expect(
        measureReadout(
          { mode, pointsPx: lanePx, running: false, linePx: lanePx },
          null
        )
      ).toEqual({ text: SCALE_UNKNOWN_TEXT, isValue: false })
    }
  })

  test("two points: prompt, live distance, final distance", () => {
    expect(
      measureReadout(
        { mode: "points", pointsPx: null, running: true, linePx: null },
        MPP
      )
    ).toEqual({ text: "Click two points to measure", isValue: false })
    expect(
      measureReadout(
        { mode: "points", pointsPx: lanePx, running: true, linePx: null },
        MPP
      ).text
    ).toBe("Distance: 12.4 ft (click the second point)")
    expect(
      measureReadout(
        { mode: "points", pointsPx: lanePx, running: false, linePx: null },
        MPP
      )
    ).toEqual({ text: "Distance: 12.4 ft", isValue: true })
  })

  test("line length: prompt, then the length", () => {
    expect(
      measureReadout(
        { mode: "line", pointsPx: null, running: true, linePx: null },
        MPP
      ).text
    ).toBe("Click a line to measure its length")
    expect(
      measureReadout(
        { mode: "line", pointsPx: null, running: true, linePx: lanePx * 10 },
        MPP
      )
    ).toEqual({ text: "Line length: 124.0 ft", isValue: true })
  })
})
