/**
 * Measure tool readout, docked to the top left of the canvas while the tool is
 * armed.
 *
 * Shows the distance in feet (one decimal) between two clicked points, live
 * until the second click, or the length of a clicked line. The scale is the
 * job's own (`task.config.metresPerPx`, from the opened line artifact's
 * `info.metres_per_px`); without one it says the scale is unknown.
 */

import Button from "@material-ui/core/Button"
import React from "react"

import {
  getMeasuredLine,
  getMeasureMode,
  getMeasurePoints,
  isMeasureMode,
  MeasureMode,
  onMeasureChange,
  setMeasureMode,
  setMeasureSubMode
} from "../common/measure_state"
import { measureReadout, validMetresPerPx } from "../common/measure_scale"
import Session, { getState } from "../common/session"
import { distance } from "../drawable/2d/measure_geometry"
import { currentMeasuredLine } from "../drawable/2d/polyline_measure"

/** The job's image scale, or null when it has none. */
export function jobMetresPerPx(): number | null {
  return validMetresPerPx(getState().task.config.metresPerPx)
}

/**
 * Readout panel for the measure tool.
 */
export class MeasureReadoutPanel extends React.Component {
  /** unsubscribe from measure state changes */
  private offChange: (() => void) | null = null
  /** unsubscribe from the labels' changes */
  private offStore: (() => void) | null = null

  /**
   * Subscribe so the panel follows the measurement, and the measured line as
   * it changes (an undo, a redo or a sync while it is shown).
   */
  public componentDidMount(): void {
    this.offChange = onMeasureChange(() => this.forceUpdate())
    this.offStore = Session.store.subscribe(() => {
      if (isMeasureMode() && getMeasuredLine() !== null) {
        this.forceUpdate()
      }
    })
  }

  /** Stop listening when the panel goes away. */
  public componentWillUnmount(): void {
    if (this.offChange !== null) {
      this.offChange()
      this.offChange = null
    }
    if (this.offStore !== null) {
      this.offStore()
      this.offStore = null
    }
  }

  /**
   * Render the panel, or nothing while the tool is not armed.
   */
  public render(): React.ReactNode {
    if (!isMeasureMode()) {
      return null
    }
    const mode = getMeasureMode()
    const { first, second, cursor } = getMeasurePoints()
    const end = second ?? cursor
    // (the line as it stands now: an undo or a sync after the click shows)
    const line = currentMeasuredLine()
    const readout = measureReadout(
      {
        mode,
        pointsPx: first !== null && end !== null ? distance(first, end) : null,
        running: second === null,
        linePx: line?.lengthPx ?? null
      },
      jobMetresPerPx()
    )
    return (
      <div
        style={{
          position: "absolute",
          left: 12,
          top: 12,
          minWidth: 220,
          display: "flex",
          flexDirection: "column",
          gap: 6,
          padding: "8px 10px",
          borderRadius: 6,
          background: "rgba(32,32,32,0.94)",
          border: "1px solid rgba(255,255,255,0.18)",
          color: "#fff",
          fontSize: 12,
          zIndex: 20,
          // The panel sits over the canvas; without this a drag that starts on
          // it would fall through and pan the image.
          pointerEvents: "auto"
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8
          }}
        >
          <span style={{ fontWeight: 600 }}>Measure (feet)</span>
          <Button
            size="small"
            style={{ color: "#bbb", fontSize: 14, minWidth: 28, padding: 0 }}
            title="Close (Esc)"
            onClick={() => setMeasureMode(false)}
          >
            ×
          </Button>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {this.renderModeButton("points", "Two points", mode)}
          {this.renderModeButton("line", "Line length", mode)}
        </div>
        <div
          style={{
            fontSize: readout.isValue ? 15 : 12,
            fontWeight: readout.isValue ? 600 : 400,
            color: readout.isValue ? "#fff" : "#ccc"
          }}
        >
          {readout.text}
        </div>
      </div>
    )
  }

  /**
   * One of the two way-to-measure buttons.
   *
   * @param value the way it selects
   * @param caption its caption
   * @param current the way selected now
   */
  private renderModeButton(
    value: MeasureMode,
    caption: string,
    current: MeasureMode
  ): React.ReactNode {
    const selected = value === current
    return (
      <Button
        size="small"
        variant={selected ? "contained" : "outlined"}
        style={{
          fontSize: 11,
          padding: "1px 8px",
          color: selected ? "#000" : "#ddd",
          background: selected ? "#ff00ff" : undefined,
          borderColor: "rgba(255,255,255,0.35)",
          textTransform: "none"
        }}
        onClick={() => setMeasureSubMode(value)}
      >
        {caption}
      </Button>
    )
  }
}
