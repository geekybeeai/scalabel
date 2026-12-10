import React from "react"

import { fetchEmbedExport } from "../common/embed_export"
import Session from "../common/session"
import { getSegmentDeletePhase } from "../common/segment_delete_state"
import { disarmOneShotTools } from "../common/tool_arming"

interface State {
  /** True while the lines are being handed to the parent page */
  busy: boolean
}

/**
 * "Rotate image" for embedded mode: hands the current lines to the parent page,
 * which opens its rotation dialog. A saved angle turns the image and every line
 * on the server, and the parent reopens the editor on the turned lines; a
 * cancelled one leaves this session as it is. The editor's own R / Shift+R
 * buttons only turn the view by 90 degrees and are not saved.
 *
 * Rendered beside Save & Continue (see `drawable_viewer.tsx`).
 */
export class RotateImageButton extends React.Component<{}, State> {
  /**
   * Constructor
   *
   * @param props
   */
  constructor(props: {}) {
    super(props)
    this.state = { busy: false }
    this.handleRotate = this.handleRotate.bind(this)
  }

  /**
   * Fetch the current lines and post them to the parent with a request to open
   * the rotation dialog. Refused while a line is being drawn or a segment
   * delete is being previewed, as the view rotation is.
   */
  private async handleRotate(): Promise<void> {
    if (
      this.state.busy ||
      Session.label2dList.isDrawingInProgress() ||
      getSegmentDeletePhase() === "preview"
    ) {
      return
    }
    this.setState({ busy: true })
    disarmOneShotTools()
    try {
      const { sessionId, annotations } = await fetchEmbedExport()
      window.parent.postMessage(
        { type: "scalabel:rotate-image", sessionId, annotations },
        window.location.origin
      )
    } catch (err) {
      // eslint-disable-next-line no-alert
      window.alert(
        `Could not read the lines: ${(err as Error).message}. Your edits ` +
          `remain in this session — please try again.`
      )
    } finally {
      // The parent replaces this editor when the angle is saved; when the
      // dialog is cancelled the user carries on here.
      this.setState({ busy: false })
    }
  }

  /**
   * Render the button
   */
  public render(): React.ReactNode {
    const busy = this.state.busy
    return (
      <button
        type="button"
        disabled={busy}
        title="Turn the image to any angle. The lines turn with it and later steps use the saved angle."
        onClick={() => {
          void this.handleRotate()
        }}
        style={{
          padding: "6px 14px",
          marginRight: 8,
          background: "transparent",
          color: "#fff",
          border: "1px solid #8a8a8a",
          borderRadius: 4,
          cursor: busy ? "not-allowed" : "pointer",
          fontWeight: 600,
          fontSize: 13,
          lineHeight: "18px",
          whiteSpace: "nowrap"
        }}
      >
        Rotate image
      </button>
    )
  }
}
