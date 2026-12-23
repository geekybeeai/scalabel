import React from "react"

import {
  claimEmbedAction,
  fetchEmbedExport,
  isEmbedActionBusy,
  onEmbedActionBusyChange,
  releaseEmbedAction
} from "../common/embed_export"

interface State {
  /** True while a Save & Close request is in flight */
  saving: boolean
  /** True while Save & Close or Rotate image is in flight (the shared flag) */
  busy: boolean
}

/**
 * "Save & Close" for embedded mode: fetch the project export, hand it to the
 * parent window, then close the ephemeral edit session.
 *
 * Rendered at the right end of the viewer's toolbar row (see
 * `drawable_viewer.tsx`) so it sits on the same line as the drawing tools.
 * It shares one in-flight flag with Rotate image (common/embed_export).
 */
export class SaveCloseButton extends React.Component<{}, State> {
  /** unsubscribe from the shared flag */
  private unsubscribe: (() => void) | null = null

  /**
   * Constructor
   *
   * @param props
   */
  constructor(props: {}) {
    super(props)
    this.state = { saving: false, busy: isEmbedActionBusy() }
    this.handleSaveAndClose = this.handleSaveAndClose.bind(this)
  }

  /** Follow the shared flag. */
  public componentDidMount(): void {
    this.unsubscribe = onEmbedActionBusyChange(() =>
      this.setState({ busy: isEmbedActionBusy() })
    )
  }

  /** Stop following it. */
  public componentWillUnmount(): void {
    if (this.unsubscribe !== null) {
      this.unsubscribe()
    }
  }

  /**
   * Hand the editor's lines to the parent window, then fire-and-forget
   * /closeEditSession to delete the ephemeral project (unless edits were still
   * on their way to the server: the hourly cleanup removes it then).
   */
  private async handleSaveAndClose(): Promise<void> {
    if (this.state.saving || !claimEmbedAction()) {
      return
    }
    this.setState({ saving: true })

    let sessionId = ""
    let annotations: unknown = null
    let pending = false
    try {
      ;({ sessionId, annotations, pending } = await fetchEmbedExport())
    } catch (err) {
      // eslint-disable-next-line no-alert
      window.alert(
        `Save failed: ${(err as Error).message}. Your edits remain in this ` +
          `session — please try again.`
      )
      releaseEmbedAction()
      this.setState({ saving: false })
      return
    }

    window.parent.postMessage(
      { type: "scalabel:saved", sessionId, annotations },
      window.location.origin
    )

    // (edits still on their way would write the session again after it is
    // deleted: then the hourly cleanup removes it instead)
    if (!pending) {
      void fetch(
        `./closeEditSession?sessionId=${encodeURIComponent(sessionId)}`,
        { method: "POST" }
      ).catch(() => {
        /* swallow — the cleanup task will catch it */
      })
    }

    // Leave saving=true and the shared flag taken, so neither button works
    // until the parent closes the modal, which destroys this iframe.
  }

  /**
   * Render the button
   */
  public render(): React.ReactNode {
    const saving = this.state.saving
    const disabled = saving || this.state.busy
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          void this.handleSaveAndClose()
        }}
        style={{
          padding: "6px 16px",
          background: disabled ? "#5a5a5a" : "#0a84ff",
          color: "#fff",
          border: "none",
          borderRadius: 4,
          cursor: disabled ? "not-allowed" : "pointer",
          fontWeight: 600,
          fontSize: 13,
          lineHeight: "20px",
          whiteSpace: "nowrap"
        }}
      >
        {saving ? "Saving…" : "Save & Continue"}
      </button>
    )
  }
}
