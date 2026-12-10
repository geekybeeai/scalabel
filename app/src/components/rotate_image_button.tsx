import React from "react"

import {
  claimEmbedAction,
  fetchEmbedExport,
  isEmbedActionBusy,
  onEmbedActionBusyChange,
  releaseEmbedAction
} from "../common/embed_export"
import Session from "../common/session"
import { getSegmentDeletePhase } from "../common/segment_delete_state"

/** The parent page's message when its rotation dialog has closed without a turn. */
export const ROTATE_CLOSED_MESSAGE = "scalabel:rotate-closed"

interface State {
  /** True while Rotate image or Save & Close is in flight */
  busy: boolean
}

/**
 * "Rotate image" for embedded mode: hands the current lines to the parent page,
 * which opens its rotation dialog. A saved angle turns the image and every line
 * on the server, and the parent reopens the editor on the turned lines; a
 * cancelled one leaves this session as it is (the parent says so with
 * ROTATE_CLOSED_MESSAGE). The editor's own R / Shift+R buttons only turn the
 * view by 90 degrees and are not saved.
 *
 * It shares one in-flight flag with Save & Close (common/embed_export): neither
 * starts while the other is going, and Rotate stays busy until the parent's
 * dialog has closed, so a double click sends one request.
 *
 * Rendered beside Save & Continue (see `drawable_viewer.tsx`).
 */
export class RotateImageButton extends React.Component<{}, State> {
  /** whether this button holds the shared flag (its dialog is open) */
  private rotating = false
  /** unsubscribe from the shared flag */
  private unsubscribe: (() => void) | null = null

  /**
   * Constructor
   *
   * @param props
   */
  constructor(props: {}) {
    super(props)
    this.state = { busy: isEmbedActionBusy() }
    this.handleRotate = this.handleRotate.bind(this)
    this.handleMessage = this.handleMessage.bind(this)
  }

  /** Follow the shared flag and the parent's messages. */
  public componentDidMount(): void {
    this.unsubscribe = onEmbedActionBusyChange(() =>
      this.setState({ busy: isEmbedActionBusy() })
    )
    window.addEventListener("message", this.handleMessage)
  }

  /** Stop following them. */
  public componentWillUnmount(): void {
    if (this.unsubscribe !== null) {
      this.unsubscribe()
    }
    window.removeEventListener("message", this.handleMessage)
  }

  /**
   * The parent's dialog closed without a turn: the editor is free again.
   *
   * @param event
   */
  private handleMessage(event: MessageEvent): void {
    if (
      event.origin !== window.location.origin ||
      event.source !== window.parent ||
      (event.data as { type?: string } | null)?.type !== ROTATE_CLOSED_MESSAGE
    ) {
      return
    }
    if (this.rotating) {
      this.rotating = false
      releaseEmbedAction()
    }
  }

  /**
   * Fetch the current lines and post them to the parent with a request to open
   * the rotation dialog. Refused while a line is being drawn or a segment
   * delete is being previewed, as the view rotation is, and while Save & Close
   * or another rotate is in flight. The tools stay as they are: a turn reopens
   * the editor anyway, and a cancelled one leaves the user's picks in place.
   */
  private async handleRotate(): Promise<void> {
    if (
      Session.label2dList.isDrawingInProgress() ||
      getSegmentDeletePhase() === "preview" ||
      !claimEmbedAction()
    ) {
      return
    }
    try {
      const { sessionId, annotations } = await fetchEmbedExport()
      this.rotating = true
      window.parent.postMessage(
        { type: "scalabel:rotate-image", sessionId, annotations },
        window.location.origin
      )
    } catch (err) {
      releaseEmbedAction()
      // eslint-disable-next-line no-alert
      window.alert(
        `Could not read the lines: ${(err as Error).message}. Your edits ` +
          `remain in this session — please try again.`
      )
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
