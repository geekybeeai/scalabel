/**
 * Image scale and feet formatting for the measure tool.
 *
 * Pure functions, shared by the server (which takes the scale from the opened
 * line artifact's `info.metres_per_px`) and the editor (which shows feet).
 *
 * The scale is the one the backend draws the DWG at (Stage 06, Web Mercator at
 * the request's latitude and zoom). Without a valid one the tool says the
 * scale is unknown: a scale is never guessed.
 */

/** Metres in one international foot. */
export const METRES_PER_FOOT = 0.3048

/**
 * Largest scale taken as real, in metres per image pixel. Our images are about
 * 0.06 m/px; anything this coarse is not a satellite image we made.
 */
const MAX_METRES_PER_PX = 100

/**
 * The scale when `value` is a usable metres-per-pixel number, else null.
 *
 * @param value candidate scale (any type: it comes from a JSON payload)
 */
export function validMetresPerPx(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null
  }
  return value > 0 && value <= MAX_METRES_PER_PX ? value : null
}

/**
 * The scale carried by a line artifact (`info.metres_per_px`), else null.
 *
 * @param artifact the artifact (DatasetExport plus optional info)
 */
export function artifactMetresPerPx(artifact: unknown): number | null {
  if (typeof artifact !== "object" || artifact === null) {
    return null
  }
  const info = (artifact as { info?: unknown }).info
  if (typeof info !== "object" || info === null) {
    return null
  }
  return validMetresPerPx((info as { metres_per_px?: unknown }).metres_per_px)
}

/**
 * Image pixels to feet.
 *
 * @param px a length in image pixels
 * @param metresPerPx the image scale
 */
export function pxToFeet(px: number, metresPerPx: number): number {
  return (px * metresPerPx) / METRES_PER_FOOT
}

/**
 * A length in feet as users read it: one decimal, e.g. `12.4 ft`.
 *
 * @param feet the length in feet
 */
export function formatFeet(feet: number): string {
  // (rounded first so -0.04 never prints as "-0.0")
  const tenths = Math.round(feet * 10) / 10
  return `${(tenths === 0 ? 0 : tenths).toFixed(1)} ft`
}

/**
 * A pixel length in feet, or null when the scale is unknown.
 *
 * @param px a length in image pixels
 * @param metresPerPx the image scale, null when unknown
 */
export function formatPxAsFeet(
  px: number,
  metresPerPx: number | null
): string | null {
  if (metresPerPx === null || !Number.isFinite(px)) {
    return null
  }
  return formatFeet(pxToFeet(px, metresPerPx))
}

/** What the readout panel shows. */
export interface MeasureReadout {
  /** the main line: a distance in feet, or what to do next */
  text: string
  /** whether `text` is a measurement (shown bold) */
  isValue: boolean
}

/** Shown in place of feet when the job carries no image scale. */
export const SCALE_UNKNOWN_TEXT =
  "Scale unknown for this job: feet cannot be shown"

/**
 * The readout for the tool's current state.
 *
 * @param view what is measured
 * @param view.mode "points" (two clicks) or "line" (a line's length)
 * @param view.pointsPx straight distance in image px of the picks (to the
 * cursor while the second pick is pending), null before the first pick
 * @param view.running whether the second pick is still pending
 * @param view.linePx length in image px of the picked line, null when none
 * @param metresPerPx the image scale, null when unknown
 */
export function measureReadout(
  view: {
    mode: "points" | "line"
    pointsPx: number | null
    running: boolean
    linePx: number | null
  },
  metresPerPx: number | null
): MeasureReadout {
  if (metresPerPx === null) {
    return { text: SCALE_UNKNOWN_TEXT, isValue: false }
  }
  if (view.mode === "line") {
    const feet =
      view.linePx === null ? null : formatPxAsFeet(view.linePx, metresPerPx)
    return feet === null
      ? { text: "Click a line to measure its length", isValue: false }
      : { text: `Line length: ${feet}`, isValue: true }
  }
  const feet =
    view.pointsPx === null ? null : formatPxAsFeet(view.pointsPx, metresPerPx)
  if (feet === null) {
    return { text: "Click two points to measure", isValue: false }
  }
  return {
    text: view.running
      ? `Distance: ${feet} (click the second point)`
      : `Distance: ${feet}`,
    isValue: true
  }
}
