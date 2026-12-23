/**
 * Transient, non-Redux state for the measure tool.
 *
 * Mirrors `straighten_state.ts`: armed from the Viewer2D toolbar, fed by
 * Label2dCanvas clicks. The tool only reads: it never changes a label, so
 * nothing here reaches the undo stack or the saved file.
 *
 * Two ways to measure, chosen in the readout panel. "points": click two
 * points for the straight distance between them; until the second click the
 * cursor stands in for it, so the distance runs live, and a third click starts
 * a new measurement. The canvas hands over both already snapped to the lines
 * (`snapMeasurePoint`). "line": click a line for its length along the line,
 * curves included.
 */
import { MeasurePt } from "../drawable/2d/measure_geometry"
import { IdType } from "../types/state"

/** How the tool measures. */
export type MeasureMode = "points" | "line"

/** A line picked for its length. */
export interface MeasuredLine {
  /** the label measured */
  labelId: IdType
  /** its length along the line (image px) */
  lengthPx: number
  /** the line as straight pieces, to highlight it (image frame) */
  path: MeasurePt[]
}

let armed = false
let mode: MeasureMode = "points"
let first: MeasurePt | null = null
let second: MeasurePt | null = null
let cursor: MeasurePt | null = null
let line: MeasuredLine | null = null

const listeners = new Set<() => void>()
/** told only when the tool is armed or disarmed (the toolbar button's colour) */
const armListeners = new Set<() => void>()

/** Notify every listener. */
function notify(): void {
  listeners.forEach((listener) => listener())
}

/** Whether the measure tool is armed. */
export function isMeasureMode(): boolean {
  return armed
}

/**
 * Arm or disarm the tool. Disarming drops the measurement shown.
 *
 * @param on whether the tool should be armed
 */
export function setMeasureMode(on: boolean): void {
  if (armed === on) {
    return
  }
  armed = on
  first = null
  second = null
  cursor = null
  line = null
  notify()
  armListeners.forEach((listener) => listener())
}

/** The way the tool measures (a sticky choice). */
export function getMeasureMode(): MeasureMode {
  return mode
}

/**
 * Switch between two points and line length; drops the measurement shown.
 *
 * @param next the new way to measure
 */
export function setMeasureSubMode(next: MeasureMode): void {
  if (mode === next) {
    return
  }
  mode = next
  first = null
  second = null
  cursor = null
  line = null
  notify()
}

/**
 * Take a click in "points" mode: the first point, then the second; a click
 * after a finished measurement starts a new one.
 *
 * @param p the click (image frame)
 */
export function addMeasurePoint(p: MeasurePt): void {
  if (first === null || second !== null) {
    first = { x: p.x, y: p.y }
    second = null
  } else {
    second = { x: p.x, y: p.y }
  }
  cursor = null
  notify()
}

/** Whether the first point waits for the second (the distance runs live). */
export function isMeasureRunning(): boolean {
  return armed && mode === "points" && first !== null && second === null
}

/**
 * Follow the cursor while the first point waits for the second (the live
 * distance). Ignored otherwise, so ordinary mouse moves notify no one.
 *
 * @param p the cursor (image frame)
 * @returns whether the live distance changed
 */
export function setMeasureCursor(p: MeasurePt): boolean {
  if (!isMeasureRunning()) {
    return false
  }
  if (cursor !== null && cursor.x === p.x && cursor.y === p.y) {
    return false
  }
  cursor = { x: p.x, y: p.y }
  notify()
  return true
}

/**
 * Show a picked line's length, or clear it with null.
 *
 * @param picked the line measured
 */
export function setMeasuredLine(picked: MeasuredLine | null): void {
  line = picked
  notify()
}

/** The points of the measurement: first, second (null while running) and the cursor. */
export function getMeasurePoints(): {
  first: MeasurePt | null
  second: MeasurePt | null
  cursor: MeasurePt | null
} {
  return { first, second, cursor }
}

/** The line measured, if any. */
export function getMeasuredLine(): MeasuredLine | null {
  return line
}

/**
 * Drop the measurement shown, keeping the tool armed.
 *
 * @returns whether there was one to drop
 */
export function clearMeasure(): boolean {
  if (first === null && second === null && line === null) {
    return false
  }
  first = null
  second = null
  cursor = null
  line = null
  notify()
  return true
}

/**
 * Subscribe to changes.
 *
 * @param listener called after every change
 * @returns an unsubscribe function
 */
export function onMeasureChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Subscribe to arming changes only (not to every measurement change, which
 * follows the cursor).
 *
 * @param listener called after the tool is armed or disarmed
 * @returns an unsubscribe function
 */
export function onMeasureArmedChange(listener: () => void): () => void {
  armListeners.add(listener)
  return () => {
    armListeners.delete(listener)
  }
}
