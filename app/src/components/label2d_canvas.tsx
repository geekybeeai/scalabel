import Menu from "@material-ui/core/Menu"
import MenuItem from "@material-ui/core/MenuItem"
import { withStyles } from "@material-ui/core/styles"
import * as React from "react"
import { connect } from "react-redux"

import { changeSelect, changeViewerConfig } from "../action/common"
import { changeSelectedLabelsCategories } from "../action/select"
import Session from "../common/session"
import { isInteracting, onIdle } from "../common/interaction_state"
import {
  armEmptyDrag,
  isArmed,
  didPan,
  reset as resetPanState,
  shouldDeferPointerDown
} from "../common/pointer_pan_state"
import {
  getClosedCutPick,
  isCutMode,
  onCutModeChange,
  setCutMode
} from "../common/cut_state"
import { isCurveCutMode, setCurveCutMode } from "../common/curve_cut_state"
import { isStraightenMode, setStraightenMode } from "../common/straighten_state"
import { armKey, recordKeyDown, recordKeyUp } from "../common/keyboard_state"
import {
  armSegmentDelete,
  getPickData,
  getPreviewData,
  getSegmentDeletePhase,
  isSegmentDeleteActive,
  onSegmentDeleteChange,
  resetSegmentDelete
} from "../common/segment_delete_state"
import {
  clearMarked,
  isMarked,
  markedCount,
  markLabels,
  onMarkedChange,
  toggleMarked
} from "../common/multi_delete_state"
import {
  addFreeformPoint,
  beginFreeformPath,
  completeRect,
  endFreeformPath,
  getRectPreview,
  getSelectionOverlay,
  getSelectMode,
  isFreeformActive,
  isFreeformDrawing,
  isRectSizing,
  onFreeformChange,
  resetFreeform,
  setRectFirstCorner,
  updateRectCursor
} from "../common/freeform_select_state"
import { runFreeformSelect } from "../drawable/2d/freeform_select"
import {
  Pt,
  RectSelectKind,
  rectSelectKind
} from "../drawable/2d/freeform_select_geometry"
import { applyCategoryToMarked, markedLineIds } from "../drawable/2d/multi_edit"
import { categoryDisplayName } from "./toolbar_category"
import {
  confirmClosedCut,
  CUT_CLICK_RADIUS_PX,
  CUT_SNAP_RADIUS_PX,
  CutVisibilityFilter,
  performCut,
  PolylineCutResult
} from "../drawable/2d/polyline_cut"
import {
  commitPendingSegmentDelete,
  handleSegmentDeletePick,
  SEGMENT_DELETE_PREVIEW_MS
} from "../drawable/2d/polyline_segment_delete"
import { DASH_LINE, DELETE_HIGHLIGHT_COLOR } from "../drawable/2d/common"
import { getColorByCategory, toCssColor } from "../drawable/util"
import { advanceAnts, getAntsOffset } from "../drawable/2d/marching_ants"
import { disarmOneShotTools } from "../common/tool_arming"
import {
  ContentCutCurveIcon,
  ContentCutIcon,
  CURVE_CUT_CURSOR,
  CUT_CURSOR,
  GRAB_CURSOR,
  DeleteSegmentIcon,
  STRAIGHTEN_CURSOR
} from "./cut_icon"
import { performCurveCut } from "../drawable/2d/polyline_curve_cut"
import { performSimplify } from "../drawable/2d/polyline_simplify"
import {
  captureMarkAt,
  commitStamp,
  findGuideLine,
  previewMarks
} from "../drawable/2d/polyline_stamp"
import {
  addTemplate,
  endPreview,
  getAppliedIds,
  getPreviewGuide,
  getStampOptions,
  getTemplates,
  handleStampHistoryKeyboard,
  hasApplied,
  isCaptureMode,
  isPreviewing,
  isStampMode,
  onStampChange,
  redoPositions,
  setAppliedIds,
  setCaptureMode,
  setPositions,
  setStampHandlers,
  setStampOptions,
  startPreview,
  undoPositions
} from "../common/stamp_state"
import {
  getStampCanvasClickAction,
  StampCanvasClickAction
} from "../common/stamp_interaction"
import {
  getStampHistoryTarget,
  StampHistoryTarget
} from "../common/stamp_history"
import { performDisjoint } from "../drawable/2d/polyline_disjoint"
import { disjointableAnchors } from "../drawable/2d/polyline_disjoint_geometry"
import { isDisjointMode, setDisjointMode } from "../common/disjoint_state"
import { performArc } from "../drawable/2d/polyline_arc"
import { curveThroughPoints } from "../drawable/2d/polyline_arc_geometry"
import {
  addArcPick,
  clearArcPicks,
  getArcPicks,
  isArcMode,
  setArcMode
} from "../common/arc_state"
import { isSimplifyMode, setSimplifyMode } from "../common/simplify_state"
import {
  addMeasurePoint,
  clearMeasure,
  getMeasureMode,
  getMeasurePoints,
  isMeasureMode,
  isMeasureRunning,
  onMeasureChange,
  setMeasuredLine,
  setMeasureCursor,
  setMeasureMode
} from "../common/measure_state"
import {
  currentMeasuredLine,
  findMeasuredLine,
  snapMeasurePoint
} from "../drawable/2d/polyline_measure"
import { commitGrab } from "../drawable/2d/polyline_grab_move"
import {
  endGrab,
  getGrab,
  GrabMode,
  isGrabbing,
  startGrab,
  updateGrab
} from "../common/grab_move_state"
import { performStraighten } from "../drawable/2d/polyline_straighten"
import { Key, LabelTypeName } from "../const/common"
import { Label2DHandler } from "../drawable/2d/label2d_handler"
import { Label2DList } from "../drawable/2d/label2d_list"
import { Polygon2D } from "../drawable/2d/polygon2d"
import { getShapes, isFrameLoaded } from "../functional/state_util"
import { Vector2D } from "../math/vector2d"
import { label2dViewStyle } from "../styles/label"
import { ImageViewerConfigType, PathPoint2DType, State } from "../types/state"
import {
  clearCanvas,
  getCurrentImageSize,
  imageDataToHandleId,
  MAX_CANVAS_DIMENSION
} from "../view_config/image"
import {
  ANNOTATION_RESOLUTION,
  applyViewportTransform,
  imageToViewport,
  makeViewportTransform,
  viewportImageBounds,
  viewportToImage,
  ViewportTransform
} from "../view_config/viewport"
import { Crosshair, Crosshair2D } from "./crosshair"
import {
  DrawableCanvas,
  DrawableProps,
  mapStateToDrawableProps
} from "./viewer"
import { isKeyFrame } from "./util"
import {
  projectToPath,
  StampTemplate
} from "../drawable/2d/polyline_stamp_geometry"
import { alert } from "../common/alert"
import { Severity } from "../types/common"

/** Colour of the measure tool's marks: magenta, which no line type uses. */
const MEASURE_COLOR = "#ff00ff"

interface ClassType {
  /** label canvas */
  label2d_canvas: string
  /** control canvas */
  control_canvas: string
}

interface Props extends DrawableProps {
  /** styles */
  classes: ClassType
  /** display */
  display: HTMLDivElement | null
  /** viewer id */
  id: number
}

/**
 * Canvas Viewer
 */
export class Label2dCanvas extends DrawableCanvas<Props> {
  /** The label context */
  public labelContext: CanvasRenderingContext2D | null
  /** The control context */
  public controlContext: CanvasRenderingContext2D | null

  /** drawable label list */
  private readonly _labelList: Label2DList
  /** drawing action handler */
  private readonly _labelHandler: Label2DHandler
  /** The label canvas */
  private labelCanvas: HTMLCanvasElement | null
  /** The control canvas */
  private controlCanvas: HTMLCanvasElement | null
  /** The mask to hold the display */
  private display: HTMLDivElement | null

  // Display variables
  /** The canvas height */
  private canvasHeight: number
  /** The canvas width */
  private canvasWidth: number
  /** The scale between the display and image data */
  private displayToImageRatio: number
  /** The crosshair */
  private readonly crosshair: React.RefObject<Crosshair2D>
  /** key up listener */
  private readonly _keyUpListener: (e: KeyboardEvent) => void
  /** key down listener */
  private readonly _keyDownListener: (e: KeyboardEvent) => void
  /** Logical drawable units per CSS pixel; independent of zoom/backing size. */
  private readonly _upResRatio: number = ANNOTATION_RESOLUTION
  /** Physical backing pixels per CSS pixel. */
  private _pixelRatio: number = 1
  /** Current display-only projection. */
  private _viewport: ViewportTransform | null = null
  /** Observe actual viewport resize rather than resizing on every pan. */
  private _resizeObserver: ResizeObserver | null = null
  /** The container size must be re-read before the next redraw. */
  private _sizeDirty: boolean = true
  /** devicePixelRatio the canvas buffers were last allocated for. */
  private _allocatedDpr: number = 0

  // Keyboard and mouse status
  /** The hashed list of keys currently down */
  private _keyDownMap: { [key: string]: boolean }
  /** drawable callback */
  private readonly _drawableUpdateCallback: () => void
  /** unsubscribe from interaction-idle notifications */
  private _offIdle: (() => void) | null = null
  /** last seen item index, to disarm the cut tools on item navigation */
  private _cutItemIndex: number = -1
  /**
   * Last cursor position in image coordinates, or null before the pointer has
   * entered the canvas. Lets keyboard shortcuts act on the line under the
   * cursor rather than on the redux selection, which can hold more labels than
   * the one the user means (linked labels, appended multi-select).
   */
  private _lastMousePos: Vector2D | null = null
  private _lastClientPos: { x: number; y: number } | null = null
  private _pointerDown: boolean = false
  private _pointerOutsideImage: boolean = true
  private _pressInsideImage: boolean = false
  /** Finish a drag even if the release happens outside the viewport. */
  private readonly _windowMouseUp = (event: MouseEvent): void => {
    if (this._pointerDown) {
      this.onMouseUp(event as unknown as React.MouseEvent<HTMLCanvasElement>)
    }
  }
  /** context-menu anchor (viewport px), null while the menu is closed */
  private _menuAnchor: { left: number; top: number } | null = null
  /** where the right-click landed (image frame), the marked set's pick-up point */
  private _menuImagePos: Vector2D | null = null
  /** Whether the last press was the mouse's right button */
  private _rightPressed: boolean = false
  /** line-type list anchor for the marked set, null while closed */
  private _typeMenuAnchor: { left: number; top: number } | null = null
  /** unsubscribe from delete-segment state changes */
  private _offSegmentDelete: (() => void) | null = null
  /** unsubscribe from cut-mode and closed-cut pick changes */
  private _offCutChange: (() => void) | null = null
  /** unsubscribe from marked-for-deletion set changes */
  private _offMarkedChange: (() => void) | null = null
  /** unsubscribe from freeform-select tool changes */
  private _offFreeformChange: (() => void) | null = null
  /** unsubscribe from measure-tool changes */
  private _offMeasureChange: (() => void) | null = null
  /** unsubscribe from stamp-tool changes */
  private _offStampChange: (() => void) | null = null
  /** pending commit timer for the delete-segment preview */
  private _segmentDeleteTimer: number | null = null
  /** rAF handle for the marching-ants animation */
  private _antsRAF: number | null = null

  /**
   * Constructor, handles subscription to store
   *
   * @param {Object} props: react props
   * @param props
   */
  constructor(props: Readonly<Props>) {
    super(props)

    // Constants

    // Initialization
    this._keyDownMap = {}
    this.canvasHeight = 0
    this.canvasWidth = 0
    this.displayToImageRatio = 1
    this.controlContext = null
    this.controlCanvas = null
    this.labelContext = null
    this.labelCanvas = null
    this.display = this.props.display
    this._labelList = Session.label2dList
    this._labelHandler = new Label2DHandler(this._labelList)
    this.crosshair = React.createRef()

    this._keyUpListener = (e) => {
      this.onKeyUp(e)
    }
    this._keyDownListener = (e) => {
      this.onKeyDown(e)
    }
    this._drawableUpdateCallback = this.redraw.bind(this)
  }

  /**
   * Redraw in the same commit that moves the image.
   *
   * The base class defers redraw() to the next animation frame, but the image
   * layer is repositioned synchronously during the React commit. With the
   * labels on a viewport-pinned overlay, that one-frame gap made annotations
   * visibly trail the image while panning. Only a viewer config change (pan,
   * zoom, rotation) moves the image, so every other update keeps the base
   * class's frame-batched redraw.
   */
  public componentDidUpdate(): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    if (config === this._lastViewerConfig) {
      super.componentDidUpdate()
      return
    }
    this._lastViewerConfig = config
    this.updateState(this.state)
    this.redraw()
  }

  /** Viewer config seen by the last componentDidUpdate. */
  private _lastViewerConfig: unknown = undefined

  /**
   * Component mount callback
   */
  public componentDidMount(): void {
    // The settings panel lives in the viewer so it does not pan with the
    // image, but the commit logic lives here.
    setStampHandlers(
      () => {
        this.commitStampPreview()
      },
      () => {
        this.finishStampPreview()
      }
    )
    super.componentDidMount()
    document.addEventListener("keydown", this._keyDownListener)
    document.addEventListener("keyup", this._keyUpListener)
    window.addEventListener("mouseup", this._windowMouseUp)
    this._labelList.subscribe(this._drawableUpdateCallback)
    // Labels retain device resolution during gestures; only rebuild the
    // optional non-polyline control pass when the gesture settles.
    this._offIdle = onIdle(() => this._labelList.onDrawableUpdate())
    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver(() => {
        this._sizeDirty = true
        this._labelList.onDrawableUpdate()
      })
      if (this.display !== null) this._resizeObserver.observe(this.display)
    }
    // The settings panel renders in the viewer, so its own re-render does not
    // repaint this canvas. Subscribe to the shared state instead, so tuning a
    // slider redraws the preview immediately.
    this._offStampChange = onStampChange(() => {
      this.redraw()
    })
    this._offSegmentDelete = onSegmentDeleteChange(() =>
      this.onSegmentDeleteStateChange()
    )
    this._offCutChange = onCutModeChange(() => this.redraw())
    this._offMarkedChange = onMarkedChange(() => {
      // Repaint immediately, and start/stop the marching-ants animation
      // depending on whether anything is now marked.
      this.redraw()
      this.syncMarchingAnts()
    })
    this._offFreeformChange = onFreeformChange(() => {
      this.redraw()
    })
    this._offMeasureChange = onMeasureChange(() => {
      this.redraw()
    })
  }

  /**
   * Unmount callback
   */
  public componentWillUnmount(): void {
    this._resizeObserver?.disconnect()
    setStampHandlers(null, null)
    if (this._offStampChange !== null) {
      this._offStampChange()
      this._offStampChange = null
    }
    super.componentWillUnmount()
    document.removeEventListener("keydown", this._keyDownListener)
    document.removeEventListener("keyup", this._keyUpListener)
    window.removeEventListener("mouseup", this._windowMouseUp)
    this._labelList.unsubscribe(this._drawableUpdateCallback)
    if (this._offIdle !== null) {
      this._offIdle()
      this._offIdle = null
    }
    if (this._offSegmentDelete !== null) {
      this._offSegmentDelete()
      this._offSegmentDelete = null
    }
    this._offCutChange?.()
    this._offCutChange = null
    if (getClosedCutPick()?.viewerId === this.props.id) {
      setCutMode(false)
    }
    if (this._offMarkedChange !== null) {
      this._offMarkedChange()
      this._offMarkedChange = null
    }
    if (this._offFreeformChange !== null) {
      this._offFreeformChange()
      this._offFreeformChange = null
    }
    this._offMeasureChange?.()
    this._offMeasureChange = null
    this.clearSegmentDeleteTimers()
  }

  /**
   * Set the current cursor
   *
   * @param {string} cursor - cursor type
   */
  public setCursor(cursor: string): void {
    if (this.labelCanvas !== null) {
      this.labelCanvas.style.cursor = cursor
    }
  }

  /**
   * Set the current cursor to default
   */
  public setDefaultCursor(): void {
    this.setCursor("crosshair")
  }

  /** Stable refs avoid resizing/repainting canvases during React view updates. */
  private readonly _controlCanvasRef = (
    canvas: HTMLCanvasElement | null
  ): void => {
    if (canvas !== null) this.updateCanvas(canvas, true)
  }

  private readonly _labelCanvasRef = (
    canvas: HTMLCanvasElement | null
  ): void => {
    if (canvas !== null) this.updateCanvas(canvas, false)
  }

  /**
   * Render function
   *
   * @return {React.Fragment} React fragment
   */
  public render(): JSX.Element[] {
    const { classes } = this.props
    const controlCanvas = (
      <canvas
        key="control-canvas"
        className={classes.control_canvas}
        ref={this._controlCanvasRef}
      />
    )
    const labelCanvas = (
      <canvas
        key="label2d-canvas"
        className={classes.label2d_canvas}
        ref={this._labelCanvasRef}
        onMouseDown={(e) => {
          this.onMouseDown(e)
        }}
        onMouseUp={(e) => {
          this.onMouseUp(e)
        }}
        onMouseMove={(e) => {
          this.onMouseMove(e)
        }}
        onContextMenu={(e) => {
          this.onContextMenu(e)
        }}
      />
    )
    const ch = (
      <Crosshair
        key="crosshair-canvas"
        display={this.display}
        innerRef={this.crosshair}
      />
    )

    const contextMenu = (
      <Menu
        key="cut-context-menu"
        open={this._menuAnchor !== null}
        onClose={() => {
          this._menuAnchor = null
          this.forceUpdate()
        }}
        anchorReference="anchorPosition"
        anchorPosition={
          this._menuAnchor !== null ? this._menuAnchor : undefined
        }
      >
        <MenuItem
          dense
          disabled={
            Session.label2dList.isDrawingInProgress() ||
            this.state.task.config.tracking ||
            (
              this.state.user.viewerConfigs[this.props.id] as unknown as {
                showCurvesOnly?: boolean
              }
            ).showCurvesOnly === true
          }
          onClick={() => {
            this._menuAnchor = null
            // Arm from a clean state: a tool left armed would take the click.
            disarmOneShotTools()
            setCutMode(true)
            this.setCursor(CUT_CURSOR)
            this.forceUpdate()
          }}
        >
          <ContentCutIcon fontSize="small" style={{ marginRight: 8 }} />
          Cut polyline
        </MenuItem>
        <MenuItem
          dense
          disabled={
            Session.label2dList.isDrawingInProgress() ||
            this.state.task.config.tracking ||
            (
              this.state.user.viewerConfigs[this.props.id] as unknown as {
                showCurvesOnly?: boolean
              }
            ).showCurvesOnly === true
          }
          onClick={() => {
            this._menuAnchor = null
            disarmOneShotTools()
            setCurveCutMode(true)
            this.setCursor(CURVE_CUT_CURSOR)
            this.forceUpdate()
          }}
        >
          <ContentCutCurveIcon fontSize="small" style={{ marginRight: 8 }} />
          Divide curve
        </MenuItem>
        <MenuItem
          dense
          disabled={
            Session.label2dList.isDrawingInProgress() ||
            this.state.task.config.tracking ||
            (
              this.state.user.viewerConfigs[this.props.id] as unknown as {
                showCurvesOnly?: boolean
              }
            ).showCurvesOnly === true
          }
          onClick={() => {
            this._menuAnchor = null
            disarmOneShotTools()
            armSegmentDelete()
            this.setCursor(CUT_CURSOR)
            this.forceUpdate()
          }}
        >
          <DeleteSegmentIcon fontSize="small" style={{ marginRight: 8 }} />
          Delete segment
        </MenuItem>
        {this.renderMarkedMenuItems()}
      </Menu>
    )

    return [ch, controlCanvas, labelCanvas, contextMenu, this.renderTypeMenu()]
  }

  /**
   * Right-click entries for the marked set (shown only while lines are
   * marked): move it, copy it, set its line type.
   */
  private renderMarkedMenuItems(): JSX.Element[] {
    const count = markedLineIds(this.state, this.state.user.select.item).length
    if (count === 0) {
      return []
    }
    const disabled =
      Session.label2dList.isDrawingInProgress() ||
      this.state.task.config.tracking
    const noun = `${count} marked line${count === 1 ? "" : "s"}`
    const pickUp = (mode: GrabMode): void => {
      this._menuAnchor = null
      const from = this._menuImagePos ?? this._lastMousePos
      if (from !== null) {
        this.grabMarkedSet(mode, from)
      }
      this.forceUpdate()
    }
    return [
      <MenuItem
        key="marked-move"
        dense
        disabled={disabled || this._menuImagePos === null}
        onClick={() => pickUp(GrabMode.MOVE)}
      >
        {`Move ${noun} (W)`}
      </MenuItem>,
      <MenuItem
        key="marked-copy"
        dense
        disabled={disabled || this._menuImagePos === null}
        onClick={() => pickUp(GrabMode.COPY)}
      >
        {`Copy ${noun} (E)`}
      </MenuItem>,
      <MenuItem
        key="marked-type"
        dense
        disabled={disabled}
        onClick={() => {
          this._typeMenuAnchor = this._menuAnchor
          this._menuAnchor = null
          this.forceUpdate()
        }}
      >
        {`Line type of ${noun}...`}
      </MenuItem>
    ]
  }

  /**
   * The line-type list for the marked set, opened from the right-click menu.
   * Picking a type sets it on every marked line as one undo step.
   */
  private renderTypeMenu(): JSX.Element {
    const categories = this.state.task.config.categories ?? []
    const close = (): void => {
      this._typeMenuAnchor = null
      this.forceUpdate()
    }
    return (
      <Menu
        key="marked-type-menu"
        open={this._typeMenuAnchor !== null}
        onClose={close}
        anchorReference="anchorPosition"
        anchorPosition={
          this._typeMenuAnchor !== null ? this._typeMenuAnchor : undefined
        }
      >
        {categories.map((name, index) => {
          const rgb = getColorByCategory(index, name)
          return (
            <MenuItem
              key={`marked-type-${name}`}
              dense
              onClick={() => {
                close()
                this.applyCategoryToMarked(index)
              }}
            >
              <span
                style={{
                  display: "inline-block",
                  width: 14,
                  height: 14,
                  marginRight: 8,
                  borderRadius: 2,
                  border: "1px solid rgba(0, 0, 0, 0.3)",
                  background: `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
                }}
              />
              {index < 10 ? `${(index + 1) % 10}  ` : ""}
              {categoryDisplayName(name)}
            </MenuItem>
          )
        })}
      </Menu>
    )
  }

  /**
   * Function to redraw all canvases
   *
   * @return {boolean}
   */
  public redraw(): boolean {
    // Refresh the projection every frame; the container is measured and the
    // buffers reallocated only after a real resize.
    this.updateViewport()

    this.clear()
    if (
      this.labelCanvas !== null &&
      this.labelContext !== null &&
      this.controlCanvas !== null &&
      this.controlContext !== null
    ) {
      const config = this.state.user.viewerConfigs[this.props.id]
      const viewport = this._viewport
      if (config === undefined || viewport === null) return false
      const mode = this.state.session.mode
      const viewScale =
        "viewScale" in config
          ? (config as unknown as { viewScale: number }).viewScale
          : 1
      const hiddenLabelTypes: string[] =
        config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : []
      const hiddenCategories: number[] =
        config.hiddenCategories !== undefined ? config.hiddenCategories : []
      const lineWidthMultiplier: number =
        "lineWidthMultiplier" in config &&
        (config as unknown as { lineWidthMultiplier?: number })
          .lineWidthMultiplier !== undefined
          ? (config as unknown as { lineWidthMultiplier: number })
              .lineWidthMultiplier
          : 1
      const showCurvesOnly: boolean =
        "showCurvesOnly" in config &&
        (config as unknown as { showCurvesOnly?: boolean }).showCurvesOnly ===
          true

      const viewportBounds = viewportImageBounds(viewport)

      // Rotate the label AND control contexts identically so labels, the
      // delete/lasso overlays, and color-coded hit-testing all turn with the
      // view. Their image-frame coordinates need no changes.
      this.labelContext.save()
      this.controlContext.save()
      applyViewportTransform(this.labelContext, viewport, this._pixelRatio)
      applyViewportTransform(this.controlContext, viewport, this._pixelRatio)
      this._labelList.redraw(
        this.labelContext,
        this.controlContext,
        this.displayToImageRatio * this._upResRatio,
        config.hideLabels,
        config.hideTags,
        mode,
        viewScale,
        viewportBounds,
        hiddenLabelTypes,
        hiddenCategories,
        !isInteracting(),
        lineWidthMultiplier,
        showCurvesOnly,
        this.displayToImageRatio,
        true
      )
      this.drawSegmentDeleteOverlay(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawClosedCutPick(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawFreeformOverlay(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawGrabPreview(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawStampPreview(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawArcPreview(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawDisjointHints(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.drawMeasureOverlay(
        this.labelContext,
        this.displayToImageRatio * this._upResRatio
      )
      this.labelContext.restore()
      this.controlContext.restore()
    }
    return true
  }

  /**
   * Clear canvas
   */
  public clear(): void {
    if (
      this.labelCanvas !== null &&
      this.labelContext !== null &&
      this.controlCanvas !== null &&
      this.controlContext !== null
    ) {
      clearCanvas(this.labelCanvas, this.labelContext)
      clearCanvas(this.controlCanvas, this.controlContext)
    }
  }

  /**
   * Callback function when mouse is down
   *
   * @param {MouseEvent} e - event
   */
  public onMouseDown(e: React.MouseEvent<HTMLCanvasElement>): void {
    this._rightPressed = e.button === 2
    if (e.button !== 0 || this.checkFreeze()) {
      return
    }
    if (
      !isKeyFrame(
        this.state.user.select.item,
        this.state.task.config.keyInterval
      )
    ) {
      alert(
        Severity.WARNING,
        "You can not edit label in non-keyframe, please press CTRL + left/right arrow to the nearest keyframe"
      )
      return
    }
    this._pointerDown = true
    // Control + click for dragging
    // get mouse position in image coordinates
    const mousePos = this.getMousePos(e)
    this._pressInsideImage = !this._pointerOutsideImage
    if (this._pointerOutsideImage) {
      const rect = this.display?.getBoundingClientRect()
      if (rect !== undefined) {
        armEmptyDrag(e.clientX - rect.left, e.clientY - rect.top)
      }
      return
    }
    const [labelIndex, handleIndex] = this.fetchHandleId(mousePos)
    resetPanState()
    // Freeform (lasso) select: armed via the toolbar, or ad-hoc via Shift+drag.
    // Begins the lasso here so the empty-space pan-arming below never runs.
    // Ctrl/Meta are excluded so Ctrl+click-mark and Ctrl-pan keep working.
    const ffConfig = this.state.user.viewerConfigs[
      this.props.id
    ] as ImageViewerConfigType
    // (Not while measuring: Measure only reads, and a Shift+click lasso would
    // mark lines for delete.)
    const freeformAllowed =
      !this._labelList.isDrawingInProgress() &&
      !this.state.task.config.tracking &&
      ffConfig?.showCurvesOnly !== true &&
      !isMeasureMode()
    if (!e.ctrlKey && !e.metaKey && freeformAllowed) {
      // Shift+drag is always a freeform lasso; the armed toolbar mode follows
      // the selected sub-mode.
      if (
        e.shiftKey ||
        (isFreeformActive() && getSelectMode() === "freeform")
      ) {
        beginFreeformPath(mousePos)
        this.setCursor("crosshair")
        return
      }
      if (isFreeformActive() && getSelectMode() === "rectangle") {
        // Consume the mousedown so the empty-space pan-arming never runs; the
        // two-click corner logic runs in onMouseUp.
        this.setCursor("crosshair")
        return
      }
    }
    // Control + click for dragging
    // get mouse position in image coordinates
    // Ctrl/Cmd drag pans anywhere via Viewer2D; never draw/edit on it.
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd+click directly on a polyline/polygon toggles it into the
      // batch-delete set; anywhere else (empty canvas, a box) falls through to
      // the pan behavior. Disabled for tracking tasks.
      if (labelIndex >= 0 && !this.state.task.config.tracking) {
        const drawable = this._labelList.labelList[labelIndex]
        if (
          drawable !== undefined &&
          (drawable.type === LabelTypeName.POLYLINE_2D ||
            drawable.type === LabelTypeName.POLYGON_2D)
        ) {
          toggleMarked(drawable.labelId)
          return
        }
      }
      return
    }
    // Delete-segment tool: while active, clicks are picks (or ignored
    // entirely during the preview countdown).
    if (isSegmentDeleteActive()) {
      if (getSegmentDeletePhase() === "preview") {
        return
      }
      const config = this.state.user.viewerConfigs[this.props.id]
      const outcome = handleSegmentDeletePick(
        mousePos,
        CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
        CUT_SNAP_RADIUS_PX / this.displayToImageRatio,
        {
          hideLabels: config.hideLabels,
          hiddenLabelTypes:
            config.hiddenLabelTypes !== undefined
              ? config.hiddenLabelTypes
              : [],
          hiddenCategories:
            config.hiddenCategories !== undefined ? config.hiddenCategories : []
        }
      )
      switch (outcome) {
        case "curve":
          alert(Severity.WARNING, "Cannot cut a curved segment.")
          break
        case "closed":
          alert(
            Severity.WARNING,
            "Delete segment works on open polylines only."
          )
          break
        case "wrong-line":
          alert(Severity.WARNING, "Pick both points on the same polyline.")
          break
        case "too-close":
          alert(Severity.WARNING, "Picked points are too close.")
          break
        case "stale":
          alert(
            Severity.WARNING,
            "The line changed — segment delete cancelled."
          )
          this.setDefaultCursor()
          break
        case "first-picked":
        case "preview-started":
        case "miss":
        case "ignored":
          break
      }
      return
    }
    // While armed, each click belongs to the cut tool. A completed cut
    // disarms it. Closed outlines wait for a second click or Enter.
    if (isCutMode()) {
      const result = performCut(
        mousePos,
        CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
        CUT_SNAP_RADIUS_PX / this.displayToImageRatio,
        this.cutVisibility(),
        this.props.id
      )
      this.handleCutResult(result)
      return
    }
    // Divide curve: splits the clicked bezier into two adjustable groups.
    // The polyline stays ONE label — nothing is cut into separate lines.
    if (isCurveCutMode()) {
      this.handleCurveCut(mousePos)
      return
    }
    // A carried line or an armed one-shot tool consumes the click entirely.
    if (this.handleArmedTool(mousePos, e.altKey)) {
      return
    }
    // Empty canvas, OR within the post-double-click pan window: defer the
    // action. A drag pans (Viewer2D, via the armed flag); a click replays the
    // draw/select in onMouseUp. Arming (rather than returning early) inside the
    // pan window ensures a click there is not silently dropped. A hit on a
    // label POINT is never deferred — and neither is a body hit while the
    // hovered label still has a point handle highlighted: trackpad users
    // double-tap to start the C+drag curve gesture, and the pan window used
    // to swallow that drag (the C+tap conversion also moves the control
    // points to the 1/3 / 2/3 marks, out from under the cursor).
    const hoveredLabel = this._labelHandler.highlightedLabel
    const liveHandle =
      hoveredLabel !== null && hoveredLabel.index === labelIndex
        ? hoveredLabel.highlightedHandle
        : -1
    if (
      shouldDeferPointerDown(labelIndex, handleIndex, Date.now(), liveHandle)
    ) {
      const rect = (this.display as HTMLDivElement).getBoundingClientRect()
      armEmptyDrag(e.clientX - rect.left, e.clientY - rect.top)
      this.setCursor("grab")
      return
    }
    if (this._labelHandler.onMouseDown(mousePos, labelIndex, handleIndex)) {
      // Panning requires the event being propagated to upper view. Not sure
      // if there is any side-effect of this propagation. Let's see.
      // e.stopPropagation()
    }
    this._labelList.onDrawableUpdate()
  }

  /**
   * Callback function when mouse is up
   *
   * @param {MouseEvent} e - event
   */
  public onMouseUp(e: React.MouseEvent<HTMLCanvasElement>): void {
    if (e.button === 0) this._pointerDown = false
    if (e.button !== 0 || this.checkFreeze()) {
      return
    }

    if (isFreeformDrawing()) {
      const path = endFreeformPath()
      if (path.length >= 3) {
        const config = this.state.user.viewerConfigs[this.props.id]
        runFreeformSelect(path, {
          hideLabels: config.hideLabels,
          hiddenLabelTypes:
            config.hiddenLabelTypes !== undefined
              ? config.hiddenLabelTypes
              : [],
          hiddenCategories:
            config.hiddenCategories !== undefined ? config.hiddenCategories : []
        })
      }
      this.setDefaultCursor()
      this._labelList.onDrawableUpdate()
      return
    }

    if (isFreeformActive() && getSelectMode() === "rectangle") {
      const rectPos = this.getMousePos(e)
      if (!isRectSizing()) {
        setRectFirstCorner(rectPos)
      } else {
        const corners = completeRect(rectPos)
        if (corners !== null) {
          const config = this.state.user.viewerConfigs[this.props.id]
          // Second corner left of the first on screen = crossing (every line
          // the box touches); otherwise window (enclosed lines only), as before.
          runFreeformSelect(
            corners,
            {
              hideLabels: config.hideLabels,
              hiddenLabelTypes:
                config.hiddenLabelTypes !== undefined
                  ? config.hiddenLabelTypes
                  : [],
              hiddenCategories:
                config.hiddenCategories !== undefined
                  ? config.hiddenCategories
                  : []
            },
            this.rectKind(corners[0], corners[2])
          )
        }
      }
      this.setCursor("crosshair")
      this._labelList.onDrawableUpdate()
      return
    }

    if (isArmed()) {
      const panned = didPan()
      resetPanState()
      this.setDefaultCursor()
      if (!panned && this._pressInsideImage) {
        // It was a click, not a pan: perform the deferred draw now (down then
        // up) so an empty-space click still adds a polyline point.
        const pos = this.getMousePos(e)
        const [li, hi] = this.fetchHandleId(pos)
        this._labelHandler.onMouseDown(pos, li, hi)
        this._labelHandler.onMouseUp(pos, li, hi)
        this._labelList.onDrawableUpdate()
      }
      return
    }

    const mousePos = this.getMousePos(e)
    const [labelIndex, handleIndex] = this.fetchHandleId(mousePos)
    this._labelHandler.onMouseUp(mousePos, labelIndex, handleIndex)
    this._labelList.onDrawableUpdate()
  }

  /**
   * Callback function when mouse moves
   *
   * @param {MouseEvent} e - event
   */
  public onMouseMove(e: React.MouseEvent<HTMLCanvasElement>): void {
    this._lastClientPos = { x: e.clientX, y: e.clientY }
    if (this.checkFreeze()) {
      return
    }

    if (this.crosshair.current !== null) {
      this.crosshair.current.onMouseMove(e)
    }

    if (isFreeformDrawing()) {
      addFreeformPoint(this.getMousePos(e))
      this.setCursor("crosshair")
      return
    }

    if (
      isFreeformActive() &&
      getSelectMode() === "rectangle" &&
      isRectSizing()
    ) {
      updateRectCursor(this.getMousePos(e))
      this.setCursor("crosshair")
      return
    }

    if (isArmed()) {
      // While a deferred empty-space gesture is in progress, do not draw/edit.
      // Viewer2D decides pan-vs-nothing from the movement threshold.
      return
    }

    // Update the currently hovered shape
    const mousePos = this.getMousePos(e)
    this._lastMousePos = mousePos
    if (isGrabbing()) {
      // The carried line follows the cursor with no button held.
      updateGrab(mousePos.x, mousePos.y)
      this._labelList.onDrawableUpdate()
      return
    }
    if (isArcMode() && getArcPicks().length > 0) {
      // Rubber-band the curve: the cursor is a provisional next point, so the
      // shape has to repaint as the mouse moves.
      this._labelList.onDrawableUpdate()
      return
    }
    // Measure: the cursor stands in for the second point, so the distance
    // runs live (repainted through the measure subscription, once: nothing
    // else needs the move while the second point is pending).
    if (isMeasureRunning()) {
      setMeasureCursor(this.measurePoint(mousePos, e.altKey))
      return
    }
    const active = this._labelList.selectedLabels.find(
      (label) =>
        label.editing && !(label instanceof Polygon2D && label.isDrawing)
    )
    const [labelIndex, handleIndex] =
      active !== undefined
        ? [active.index, active.highlightedHandle]
        : this.fetchHandleId(mousePos)
    if (
      this._labelHandler.onMouseMove(
        mousePos,
        getCurrentImageSize(this.state, this.props.id),
        labelIndex,
        handleIndex
      )
    ) {
      // Panning requires the event being propagated to upper view. Not sure
      // if there is any side-effect of this propagation. Let's see.
      // e.stopPropagation()
    }
    this._labelList.onDrawableUpdate()

    if (this._labelHandler.highlightedLabel !== null) {
      this.setCursor(this._labelHandler.highlightedLabel.highlightCursor)
    } else {
      this.setDefaultCursor()
    }

    if (isCurveCutMode()) {
      this.setCursor(CURVE_CUT_CURSOR)
      return
    }
    if (isArcMode() || isDisjointMode()) {
      this.setCursor(CUT_CURSOR)
      return
    }
    if (isStampMode() || isCaptureMode()) {
      // Both pick a line by clicking it, so they share the cut tools' aim.
      this.setCursor(CUT_CURSOR)
      return
    }
    if (isStraightenMode()) {
      this.setCursor(STRAIGHTEN_CURSOR)
      return
    }
    if (isMeasureMode()) {
      this.setCursor("crosshair")
      return
    }
    if (isCutMode() || isSegmentDeleteActive()) {
      // The scissors cursor overrides hover cursors while a tool is armed.
      this.setCursor(CUT_CURSOR)
    }
    if (isFreeformActive()) {
      this.setCursor("crosshair")
    }
  }

  /**
   * Open the canvas context menu on right-click. The menu's only entry arms
   * the one-shot cut tool — arming via menu beats cutting at the right-click
   * point because precisely right-clicking a thin polyline is hard.
   *
   * Ctrl/Cmd + right-click on a line marks it first, as Ctrl/Cmd + click does,
   * so the menu offers the entries for the marked lines. It only ever adds: a
   * Mac's Ctrl + click also opens this menu, after its press has already
   * marked or unmarked the line.
   *
   * @param {MouseEvent} e - event
   */
  public onContextMenu(e: React.MouseEvent<HTMLCanvasElement>): void {
    e.preventDefault()
    if (this.checkFreeze()) {
      return
    }
    this._menuAnchor = { left: e.clientX, top: e.clientY }
    const pos = this.getMousePos(e)
    this._menuImagePos = this._pointerOutsideImage ? null : pos
    if (this._rightPressed && (e.ctrlKey || e.metaKey)) {
      this.markLineAt(pos)
    }
    this._rightPressed = false
    this.forceUpdate()
  }

  /**
   * Add the line or outline under the cursor to the marked lines.
   *
   * @param pos image position
   */
  private markLineAt(pos: Vector2D): void {
    if (
      this._pointerOutsideImage ||
      this.state.task.config.tracking ||
      isMeasureMode() ||
      this._labelList.isDrawingInProgress()
    ) {
      return
    }
    const [labelIndex] = this.fetchHandleId(pos)
    const drawable =
      labelIndex >= 0 ? this._labelList.labelList[labelIndex] : undefined
    if (
      drawable !== undefined &&
      (drawable.type === LabelTypeName.POLYLINE_2D ||
        drawable.type === LabelTypeName.POLYGON_2D)
    ) {
      markLabels([drawable.labelId])
    }
  }

  /**
   * React to delete-segment phase changes: start the commit countdown and the
   * marching-ants animation when a preview begins; tear both down on any
   * other transition (cancel, commit, disarm).
   */
  private onSegmentDeleteStateChange(): void {
    if (getSegmentDeletePhase() === "preview") {
      if (this._segmentDeleteTimer === null) {
        this._segmentDeleteTimer = window.setTimeout(() => {
          this._segmentDeleteTimer = null
          const outcome = commitPendingSegmentDelete()
          if (outcome === "stale") {
            alert(
              Severity.WARNING,
              "The line changed — segment delete cancelled."
            )
          }
          this.setDefaultCursor()
        }, SEGMENT_DELETE_PREVIEW_MS)
      }
    } else {
      // Not previewing: cancel the pending commit timer. The marching-ants
      // animation keeps running if lines are still marked for deletion.
      if (this._segmentDeleteTimer !== null) {
        window.clearTimeout(this._segmentDeleteTimer)
        this._segmentDeleteTimer = null
      }
      // Repaint to add/remove the pick halo or erase the overlay.
      this.redraw()
    }
    this.syncMarchingAnts()
  }

  /**
   * Run the marching-ants animation while any delete affordance is on screen —
   * the delete-segment preview or one or more lines marked for batch deletion —
   * and stop it once neither is active. A single shared rAF advances the shared
   * dash offset and repaints, so the overlay and the marked lines animate in
   * lockstep.
   */
  private syncMarchingAnts(): void {
    const active = getSegmentDeletePhase() === "preview" || markedCount() > 0
    if (active) {
      if (this._antsRAF === null) {
        const step = (): void => {
          advanceAnts(0.75)
          this.redraw()
          this._antsRAF =
            getSegmentDeletePhase() === "preview" || markedCount() > 0
              ? window.requestAnimationFrame(step)
              : null
        }
        this._antsRAF = window.requestAnimationFrame(step)
      }
    } else if (this._antsRAF !== null) {
      window.cancelAnimationFrame(this._antsRAF)
      this._antsRAF = null
    }
  }

  /**
   * Clear the delete-segment preview timer and animation, if running.
   */
  private clearSegmentDeleteTimers(): void {
    if (this._segmentDeleteTimer !== null) {
      window.clearTimeout(this._segmentDeleteTimer)
      this._segmentDeleteTimer = null
    }
    if (this._antsRAF !== null) {
      window.cancelAnimationFrame(this._antsRAF)
      this._antsRAF = null
    }
  }

  /**
   * Draw one pick halo in the shared delete color.
   *
   * @param context the label canvas context
   * @param x halo center x (canvas px)
   * @param y halo center y (canvas px)
   */
  private drawPickHalo(
    context: CanvasRenderingContext2D,
    x: number,
    y: number
  ): void {
    context.beginPath()
    context.strokeStyle = "rgba(255, 0, 200, 0.8)"
    context.fillStyle = "rgba(255, 0, 200, 0.2)"
    context.lineWidth = 2
    context.arc(x, y, 12, 0, 2 * Math.PI)
    context.fill()
    context.stroke()
    context.beginPath()
    context.fillStyle = "rgba(255, 0, 200, 0.9)"
    context.arc(x, y, 5, 0, 2 * Math.PI)
    context.fill()
  }

  /**
   * Mark the first point picked on a closed outline.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas coordinate scale
   */
  private drawClosedCutPick(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    const pick = getClosedCutPick()
    if (
      pick === null ||
      pick.viewerId !== this.props.id ||
      pick.itemIndex !== this.state.user.select.item
    ) {
      return
    }
    const visibility = this.cutVisibility()
    const label = this.state.task.items[pick.itemIndex]?.labels[pick.labelId]
    if (
      label === undefined ||
      visibility.hideLabels ||
      visibility.hiddenLabelTypes.includes(label.type) ||
      visibility.hiddenCategories.includes(label.category[0])
    ) {
      return
    }
    const point = pick.openedPoints[0]
    context.save()
    context.beginPath()
    context.arc(point.x * ratio, point.y * ratio, 8, 0, 2 * Math.PI)
    context.fillStyle = "#1976d2"
    context.strokeStyle = "#ffffff"
    context.lineWidth = 2
    context.fill()
    context.stroke()
    context.restore()
  }

  /**
   * Draw the delete-segment overlay: a halo on the first pick while waiting for
   * the second and, during the preview, the doomed piece as a dashed
   * marching-ants path with halos on BOTH picked points (the
   * doomed path's ends are exactly the two pick coordinates). Drawn after
   * the labels so it always sits on top.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawSegmentDeleteOverlay(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    const pickData = getPickData()
    if (pickData === null) {
      return
    }
    context.save()
    const preview = getPreviewData()
    if (preview !== null && preview.doomed.length >= 2) {
      context.beginPath()
      context.strokeStyle = DELETE_HIGHLIGHT_COLOR
      context.lineWidth = 4
      context.setLineDash(DASH_LINE)
      context.lineDashOffset = -getAntsOffset()
      context.moveTo(preview.doomed[0].x * ratio, preview.doomed[0].y * ratio)
      for (let i = 1; i < preview.doomed.length; i++) {
        context.lineTo(preview.doomed[i].x * ratio, preview.doomed[i].y * ratio)
      }
      context.stroke()
      // Halos on both picked points, on top of the dashed path.
      context.setLineDash([])
      const first = preview.doomed[0]
      const last = preview.doomed[preview.doomed.length - 1]
      this.drawPickHalo(context, first.x * ratio, first.y * ratio)
      this.drawPickHalo(context, last.x * ratio, last.y * ratio)
    } else {
      this.drawPickHalo(
        context,
        pickData.pick1Point.x * ratio,
        pickData.pick1Point.y * ratio
      )
    }
    context.restore()
  }

  /**
   * Break the clicked line apart at the join point nearest the cursor.
   *
   * @param mousePos the click position, in image px
   */
  private handleDisjoint(mousePos: Vector2D): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    const result = performDisjoint(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    if (result === "disjointed") {
      setDisjointMode(false)
      this.setDefaultCursor()
      alert(Severity.INFO, "Disconnected into two lines.")
    } else if (result === "closed") {
      alert(Severity.WARNING, "Closed shapes cannot be disconnected.")
    } else if (result === "no-anchor") {
      // The ends of a line are already free, so only interior anchors count.
      alert(
        Severity.WARNING,
        "No join point there — click the vertex where two lines meet."
      )
    }
    this.redraw()
  }

  /**
   * Ring the anchors the disjoint tool can break, so the seams are visible.
   *
   * A merged run looks like one continuous line; without this the user would
   * have to guess where its pieces were joined.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawDisjointHints(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    if (!isDisjointMode()) {
      return
    }
    const itemIndex = this.state.user.select.item
    const item = this.state.task.items[itemIndex]
    if (item === undefined) {
      return
    }
    context.save()
    context.strokeStyle = "#4caf50"
    context.lineWidth = 2
    for (const labelId of Object.keys(item.labels)) {
      const label = item.labels[labelId]
      if (label.type !== LabelTypeName.POLYLINE_2D) {
        continue
      }
      const stored = getShapes(
        this.state,
        itemIndex,
        labelId
      ) as PathPoint2DType[]
      const points = stored.map((p) => ({
        x: p.x,
        y: p.y,
        pointType: p.pointType
      }))
      for (const i of disjointableAnchors(points, label.closed === true)) {
        context.beginPath()
        context.arc(points[i].x * ratio, points[i].y * ratio, 6, 0, 2 * Math.PI)
        context.stroke()
      }
    }
    context.restore()
  }

  /**
   * A point of the two-point distance: on the line (or its vertex or end)
   * within a few screen pixels of the mouse, whatever the zoom, so a width
   * reads as drawn. With Alt held, or no line that close, the mouse itself.
   *
   * @param mousePos the mouse, in image px
   * @param altKey whether Alt is held
   */
  private measurePoint(
    mousePos: Vector2D,
    altKey: boolean
  ): { x: number; y: number } {
    if (altKey) {
      return { x: mousePos.x, y: mousePos.y }
    }
    const config = this.state.user.viewerConfigs[
      this.props.id
    ] as ImageViewerConfigType
    return snapMeasurePoint(
      mousePos,
      CUT_SNAP_RADIUS_PX / this.displayToImageRatio,
      this.cutVisibility(),
      config.showCurvesOnly === true
    )
  }

  /**
   * Alt went down or up with the mouse at rest: the live end of the distance
   * follows at once, so the readout shows what a click would record.
   *
   * @param altKey whether Alt is held now
   */
  private refreshMeasureCursor(altKey: boolean): void {
    if (!isMeasureRunning() || this._lastClientPos === null) {
      return
    }
    const mousePos = this.getMousePos({
      clientX: this._lastClientPos.x,
      clientY: this._lastClientPos.y
    })
    setMeasureCursor(this.measurePoint(mousePos, altKey))
  }

  /**
   * Take a measure-tool click: a point of the two-point distance, or the line
   * whose length is wanted. Read only: no label changes.
   *
   * @param mousePos the click position, in image px
   * @param altKey whether Alt is held: the point stays where it is clicked
   */
  private handleMeasure(mousePos: Vector2D, altKey: boolean): void {
    if (getMeasureMode() === "points") {
      addMeasurePoint(this.measurePoint(mousePos, altKey))
      return
    }
    const config = this.state.user.viewerConfigs[
      this.props.id
    ] as ImageViewerConfigType
    const picked = findMeasuredLine(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      this.cutVisibility(),
      config.showCurvesOnly === true
    )
    setMeasuredLine(picked)
    if (picked === null) {
      alert(Severity.WARNING, "Click on a line to measure its length.")
    }
  }

  /**
   * Draw the measurement: the two points and the straight run between them
   * (to the cursor while the second point is pending), or the picked line.
   * Magenta, which no line type uses.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawMeasureOverlay(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    if (!isMeasureMode()) {
      return
    }
    context.save()
    context.strokeStyle = MEASURE_COLOR
    context.fillStyle = MEASURE_COLOR
    context.lineWidth = 2
    const line = currentMeasuredLine()
    if (getMeasureMode() === "line" && line !== null && line.path.length > 1) {
      context.lineWidth = 4
      context.globalAlpha = 0.8
      context.beginPath()
      context.moveTo(line.path[0].x * ratio, line.path[0].y * ratio)
      for (let i = 1; i < line.path.length; i++) {
        context.lineTo(line.path[i].x * ratio, line.path[i].y * ratio)
      }
      context.stroke()
    }
    const { first, second, cursor } = getMeasurePoints()
    if (getMeasureMode() === "points" && first !== null) {
      const end = second ?? cursor
      if (end !== null) {
        context.setLineDash(second === null ? [6, 4] : [])
        context.beginPath()
        context.moveTo(first.x * ratio, first.y * ratio)
        context.lineTo(end.x * ratio, end.y * ratio)
        context.stroke()
        context.setLineDash([])
      }
      for (const p of second === null ? [first] : [first, second]) {
        context.beginPath()
        context.arc(p.x * ratio, p.y * ratio, 4, 0, 2 * Math.PI)
        context.fill()
      }
    }
    context.restore()
  }

  /**
   * Record one click of the arc gesture, placing the arc on the third.
   *
   * @param mousePos the click position, in image px
   */
  private handleArcPick(mousePos: Vector2D): void {
    // Clicks simply accumulate; Enter (or a double-click) finishes the curve.
    // Auto-committing on the third click would make an arc through more than
    // three points impossible to draw.
    addArcPick({ x: mousePos.x, y: mousePos.y })
    this.redraw()
  }

  /**
   * Finish the arc gesture, placing a curve through every clicked point.
   */
  private commitArc(): void {
    const picks = getArcPicks()
    if (picks.length < 2) {
      alert(Severity.WARNING, "Click at least two points to draw a curve.")
      return
    }
    const result = performArc(picks, this.state.user.select.category)
    clearArcPicks()
    if (!result.ok) {
      // Every click landing on the same spot defines no curve. The tool stays
      // armed so the user simply clicks again.
      alert(Severity.WARNING, "Those points do not define a curve.")
    }
    this.redraw()
  }

  /**
   * Draw the arc gesture in progress: the clicks made, and the arc they imply.
   *
   * The third point follows the cursor, so the arc's sweep is visible before it
   * is committed — which is how a semicircle and an almost-full ring are told
   * apart while drawing.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawArcPreview(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    if (!isArcMode()) {
      return
    }
    const picks = getArcPicks()
    if (picks.length === 0) {
      return
    }
    context.save()
    context.strokeStyle = "#4caf50"
    context.fillStyle = "#4caf50"
    context.lineWidth = 2

    // The clicks placed so far.
    for (const p of picks) {
      context.beginPath()
      context.arc(p.x * ratio, p.y * ratio, 4, 0, 2 * Math.PI)
      context.fill()
    }

    // The cursor acts as a provisional next point, so the curve's shape — and
    // for three points its sweep — is visible before it is committed.
    const cursor = this._lastMousePos
    if (picks.length >= 1 && cursor !== null) {
      const points = curveThroughPoints([
        ...picks,
        { x: cursor.x, y: cursor.y }
      ])
      if (points !== null) {
        context.beginPath()
        context.moveTo(points[0].x * ratio, points[0].y * ratio)
        for (let i = 1; i + 2 < points.length; i += 3) {
          context.bezierCurveTo(
            points[i].x * ratio,
            points[i].y * ratio,
            points[i + 1].x * ratio,
            points[i + 1].y * ratio,
            points[i + 2].x * ratio,
            points[i + 2].y * ratio
          )
        }
        context.stroke()
      }
    }
    context.restore()
  }

  /**
   * Draw the marks that would be added by the pending stamp.
   *
   * Preview only: nothing is written until the user clicks to commit, so the
   * settings can be tuned and the marks redrawn as often as needed.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawStampPreview(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    const guideId = getPreviewGuide()
    if (guideId === null) {
      return
    }
    const marks = previewMarks(guideId, getStampOptions())
    if (marks.length === 0) {
      return
    }
    // After Apply the committed marks are drawn by the normal label path. The
    // preview still runs, so moving a slider shows where the marks WOULD go
    // before Update is pressed; it is drawn thinner so the two are
    // distinguishable rather than looking like doubled lines.
    const applied = hasApplied()
    const trace = (): void => {
      for (const mark of marks) {
        context.beginPath()
        context.moveTo(mark[0].x * ratio, mark[0].y * ratio)
        for (let i = 1; i < mark.length; i++) {
          context.lineTo(mark[i].x * ratio, mark[i].y * ratio)
        }
        context.stroke()
      }
    }
    context.save()
    // Black casing then a bright fill, matching the grab preview, so the marks
    // stay readable over imagery of any brightness.
    context.lineWidth = applied ? 3 : 4
    context.strokeStyle = "#000000"
    trace()
    context.lineWidth = applied ? 1.5 : 2
    context.strokeStyle = "#00e676"
    if (applied) {
      context.setLineDash(DASH_LINE)
    }
    trace()
    context.restore()
  }

  /**
   * Draw the line currently being carried by the cursor.
   *
   * A dashed white outline at the pending offset. Preview only: the stored
   * geometry is untouched until the drop commits.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawGrabPreview(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    const grab = getGrab()
    if (grab === null) {
      return
    }
    const state = this.state
    // One line for W/E on a line, every marked line for the marked set.
    for (const labelId of grab.labelIds) {
      const label = state.task.items[grab.itemIndex]?.labels[labelId]
      if (label === undefined) {
        continue
      }
      const drawable = this._labelList.getLabelById(labelId)
      if (!(drawable instanceof Polygon2D)) continue
      const path = drawable.getPath()
      if (path === null) continue

      const categories = state.task.config.categories
      const categoryIndex = label.category[0]
      const color = getColorByCategory(
        categoryIndex,
        categories !== undefined ? categories[categoryIndex] : undefined
      )

      context.save()
      context.translate(grab.offsetX * ratio, grab.offsetY * ratio)
      context.scale(ratio, ratio)
      // Use the same cached Bézier path as the committed line, not its controls.
      context.lineWidth = 4 / ratio
      context.strokeStyle = "#000000"
      context.stroke(path)
      context.lineWidth = 2 / ratio
      context.strokeStyle = toCssColor(color)
      context.stroke(path)
      context.restore()
    }
  }

  /**
   * Draw the in-progress freeform lasso: the accumulated path as a dashed
   * magenta polyline, closed back to its start. Drawn on top of the labels
   * like the delete-segment overlay.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale (displayToImageRatio * upResRatio)
   */
  private drawFreeformOverlay(
    context: CanvasRenderingContext2D,
    ratio: number
  ): void {
    const path = getSelectionOverlay()
    if (path.length < 2) {
      return
    }
    const rect = getSelectMode() === "rectangle" ? getRectPreview() : null
    if (rect !== null) {
      this.drawRectOverlay(context, ratio, rect)
      return
    }
    context.save()
    context.beginPath()
    context.strokeStyle = DELETE_HIGHLIGHT_COLOR
    context.lineWidth = 2
    context.setLineDash(DASH_LINE)
    context.lineDashOffset = -getAntsOffset()
    context.moveTo(path[0].x * ratio, path[0].y * ratio)
    for (let i = 1; i < path.length; i++) {
      context.lineTo(path[i].x * ratio, path[i].y * ratio)
    }
    context.closePath()
    context.stroke()
    context.restore()
  }

  /**
   * Whether a rectangle from `first` to `second` (image frame) is a window or
   * a crossing, from where the two corners sit on SCREEN (the view may be
   * rotated).
   *
   * @param first the first corner (image frame)
   * @param second the second corner (image frame)
   */
  private rectKind(first: Pt, second: Pt): RectSelectKind {
    const viewport = this._viewport
    if (viewport === null) {
      return "window"
    }
    return rectSelectKind(
      imageToViewport(new Vector2D(first.x, first.y), viewport),
      imageToViewport(new Vector2D(second.x, second.y), viewport)
    )
  }

  /**
   * Draw the rectangle being sized, AutoCAD style: a window (left to right)
   * has a solid outline and a blue fill, a crossing (right to left) a dashed
   * outline and a green fill.
   *
   * @param context the label canvas context
   * @param ratio image-to-canvas scale
   * @param rect the four corners (first corner, ..., cursor corner)
   */
  private drawRectOverlay(
    context: CanvasRenderingContext2D,
    ratio: number,
    rect: Pt[]
  ): void {
    const crossing = this.rectKind(rect[0], rect[2]) === "crossing"
    context.save()
    context.beginPath()
    context.moveTo(rect[0].x * ratio, rect[0].y * ratio)
    for (let i = 1; i < rect.length; i++) {
      context.lineTo(rect[i].x * ratio, rect[i].y * ratio)
    }
    context.closePath()
    context.fillStyle = crossing
      ? "rgba(0, 200, 83, 0.18)"
      : "rgba(33, 150, 243, 0.18)"
    context.fill()
    context.strokeStyle = crossing
      ? "rgba(0, 200, 83, 0.95)"
      : "rgba(33, 150, 243, 0.95)"
    context.lineWidth = 2
    context.setLineDash(crossing ? DASH_LINE : [])
    context.stroke()
    context.restore()
  }

  /**
   * Callback function when key is down
   *
   * @param {KeyboardEvent} e - event
   */
  public onKeyDown(e: KeyboardEvent): void {
    // Mirror the physical key state into the module-level record FIRST (before
    // any early return): drawables read held keys from there at mouse-down
    // time, since their per-instance key maps are wiped by select-on-click
    // rebuilds. Plain presses also open the press-then-click arm window —
    // laptop palm rejection blocks trackpad taps while a key is held, so the
    // C/D click gestures must work sequentially too. See
    // common/keyboard_state.ts.
    recordKeyDown(e.key, e.code)
    if (!e.ctrlKey && !e.metaKey) {
      armKey(e.key, Date.now())
    }
    if (this.checkFreeze()) {
      return
    }
    if (this._lastClientPos !== null) {
      this._lastMousePos = this.getMousePos({
        clientX: this._lastClientPos.x,
        clientY: this._lastClientPos.y
      })
    }

    if (e.key === Key.ALT) {
      this.refreshMeasureCursor(e.altKey)
    }

    if (e.key === Key.ESCAPE && isSegmentDeleteActive()) {
      // Escape cancels the pending delete at any phase — nothing committed.
      resetSegmentDelete()
      this.setDefaultCursor()
      return
    }

    if (
      e.key === Key.ENTER &&
      getClosedCutPick()?.viewerId === this.props.id &&
      this.canRunShortcut(e)
    ) {
      e.preventDefault()
      this.handleCutResult(confirmClosedCut(this.cutVisibility(), this.props.id))
      return
    }

    if (e.key === Key.ENTER && isArcMode()) {
      // Enter finishes the curve. Clicks accumulate rather than committing at
      // a fixed count, so the gesture has to be closed explicitly.
      e.preventDefault()
      this.commitArc()
      return
    }

    if (e.key === Key.ESCAPE && this.handleEscape()) {
      return
    }

    if (e.key === Key.SPACE) {
      // Space toggles the image layer (same as the sidebar "Show image"
      // checkbox). Skip when typing in a text field, where Space is input.
      const target = e.target as HTMLElement | null
      const typing =
        target !== null &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      if (!typing) {
        e.preventDefault()
        const config = this.state.user.viewerConfigs[this.props.id]
        Session.dispatch(
          changeViewerConfig(this.props.id, {
            ...config,
            hideImage: !(config.hideImage ?? false)
          })
        )
        return
      }
    }

    if (
      (e.key === "r" || e.key === "R") &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      // R rotates the view 90° clockwise; Shift+R counter-clockwise.
      // Display-only (stored coords stay in the original frame). Skipped
      // while typing, while drawing, and during a delete-segment preview.
      if (this.canRunShortcut(e)) {
        e.preventDefault()
        const config = this.state.user.viewerConfigs[
          this.props.id
        ] as ImageViewerConfigType
        const current = config.rotation ?? 0
        const delta = e.shiftKey ? -90 : 90
        const rotation = (((current + delta) % 360) + 360) % 360
        const newConfig: ImageViewerConfigType = { ...config, rotation }
        Session.dispatch(changeViewerConfig(this.props.id, newConfig))
        return
      }
    }

    if (
      (e.key === "w" || e.key === "W" || e.key === "e" || e.key === "E") &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      // W picks up the hovered line so it follows the cursor; E does the same
      // with a copy, leaving the original in place. A click drops it, Escape
      // cancels. Press-move-click rather than press-and-drag: a drag would
      // collide with the pan/reshape handling on mouse-down, and this works on
      // a trackpad where holding a button while moving is awkward.
      if (this.canRunShortcut(e)) {
        e.preventDefault()
        const copy = e.key === "e" || e.key === "E"
        this.grabHoveredLine(copy ? GrabMode.COPY : GrabMode.MOVE)
        return
      }
    }

    if (
      (e.key === "a" || e.key === "A") &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      // A straightens the single curve nearest the CURSOR — the keyboard
      // equivalent of the straighten toolbar button. Hover-targeted, not
      // selection-targeted (selection can hold more labels than the user
      // means), and per-curve, not whole-line (a merged line holds several
      // curve groups in one label). NOT bound to S: the title bar already claims bare S for Save on
      // document keydown and calls preventDefault, so an S binding here never
      // ran. Skipped while typing (A is input there) and while drawing, where
      // the line is not committed yet.
      if (this.canRunShortcut(e)) {
        e.preventDefault()
        this.straightenSelection()
        return
      }
    }

    if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A number key sets the category: it applies to every selected label and
      // becomes the default for the next line drawn. 1 is the first category
      // in the sidebar, matching what the user reads there rather than the
      // zero-based index underneath. 0 is accepted as the tenth slot.
      // Skipped while typing (digits are input there) and while drawing, where
      // switching category mid-line would apply to the wrong thing.
      if (this.canRunShortcut(e)) {
        const digit = Number(e.key)
        const categoryIndex = digit === 0 ? 9 : digit - 1
        const categories = this.state.task.config.categories
        if (categoryIndex < categories.length) {
          e.preventDefault()
          Session.dispatch(changeSelect({ category: categoryIndex }))
          // Only retarget existing labels when something is actually
          // selected: changeSelectedLabelsCategories dereferences
          // labelIds[0][0] and would throw on an empty selection.
          const state = Session.getState()
          const hasSelected = Object.values(state.user.select.labels).some(
            (ids) => ids.length > 0
          )
          if (hasSelected) {
            Session.dispatch(
              changeSelectedLabelsCategories(state, [categoryIndex])
            )
          }
          return
        }
      }
    }

    // While placing marks by hand, Ctrl+Z/Y act on the placements rather than
    // the annotation: they are not in redux yet, so DrawHistory cannot see
    // them, and a mis-click is exactly what undo is expected to fix.
    if (
      getStampHistoryTarget({
        previewing: isPreviewing(),
        evenSpacing: getStampOptions().evenSpacing,
        hasApplied: hasApplied()
      }) === StampHistoryTarget.POSITIONS
    ) {
      if (this.handlePlacementUndo(e)) {
        e.preventDefault()
        return
      }
    }

    // Polyline-level undo/redo (Ctrl/Cmd+Z / Ctrl/Cmd+Y / Ctrl/Cmd+Shift+Z).
    // Only swallow the shortcut when it actually did something.
    if (handleStampHistoryKeyboard(e)) {
      e.preventDefault()
      return
    }

    const key = e.key
    this._keyDownMap[key] = true
    this._labelHandler.onKeyDown(e)
    this._labelList.onDrawableUpdate()
  }

  /**
   * Divide the curve at a click and report the outcome.
   *
   * A successful divide disarms the one-shot tool; a rejection keeps it armed
   * so the user can re-aim. The polyline is never broken in two — only the
   * bezier under the click is split into two adjustable groups.
   *
   * @param mousePos the click position in image coordinates
   */
  private handleCurveCut(mousePos: Vector2D): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    const result = performCurveCut(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      CUT_SNAP_RADIUS_PX / this.displayToImageRatio,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    switch (result) {
      case "cut":
        setCurveCutMode(false)
        this.setDefaultCursor()
        break
      // No "closed" case: dividing only inserts an anchor, so closed rings are
      // valid targets and never rejected.
      case "near-endpoint":
        alert(Severity.WARNING, "Too close to an endpoint to divide.")
        break
      default:
        break
    }
  }

  /** Viewer filters shared by both steps of the cut gesture. */
  private cutVisibility(): CutVisibilityFilter {
    const config = this.state.user.viewerConfigs[this.props.id]
    return {
      hideLabels: config.hideLabels,
      hiddenLabelTypes: config.hiddenLabelTypes ?? [],
      hiddenCategories: config.hiddenCategories ?? []
    }
  }

  /**
   * Update the cut tool and report how to complete a pending pick.
   *
   * @param result the outcome of the cut gesture
   */
  private handleCutResult(result: PolylineCutResult): void {
    switch (result) {
      case "cut":
        setCutMode(false)
        this.setDefaultCursor()
        break
      case "first-picked":
        alert(
          Severity.INFO,
          "Click a second point to split, or press Enter to open here."
        )
        break
      case "curve":
        alert(Severity.WARNING, "Cannot cut a curved segment.")
        break
      case "closed":
        alert(Severity.WARNING, "Cut works on polylines only.")
        break
      case "near-endpoint":
        alert(
          Severity.WARNING,
          getClosedCutPick() === null
            ? "Too close to an endpoint to cut."
            : "Pick a point farther from the first cut."
        )
        break
      case "wrong-line":
        alert(Severity.WARNING, "Pick the second point on the same outline.")
        break
      case "wrong-viewer":
        alert(
          Severity.WARNING,
          "Finish the cut in the viewer where you picked the first point, or press Esc to cancel."
        )
        break
      case "stale":
        alert(Severity.WARNING, "The outline changed. Pick the first point again.")
        break
      case "miss":
        break
    }
  }

  /**
   * Cancel whatever one-shot tool or gesture is active.
   *
   * Returns true when something was cancelled, so the caller can stop
   * processing the key.
   */
  private handleEscape(): boolean {
    if (isDisjointMode()) {
      setDisjointMode(false)
      this.setDefaultCursor()
      this.redraw()
      return true
    }
    if (isArcMode()) {
      // First Esc abandons a half-drawn arc; a second disarms the tool, so a
      // mis-click does not force re-arming from the toolbar.
      if (getArcPicks().length > 0) {
        clearArcPicks()
      } else {
        setArcMode(false)
        this.setDefaultCursor()
      }
      this.redraw()
      return true
    }
    if (isPreviewing()) {
      // Discard the previewed marks; nothing was written.
      endPreview()
      this.setDefaultCursor()
      this.redraw()
      return true
    }
    if (isGrabbing()) {
      // Cancel the carry: nothing was committed, so the line simply snaps back.
      endGrab()
      this.setDefaultCursor()
      this.redraw()
      return true
    }

    if (isMeasureMode()) {
      // First Esc drops the measurement shown; a second closes the tool. (After
      // a carried line, a half-drawn arc or a preview: those are cancelled first.)
      if (!clearMeasure()) {
        setMeasureMode(false)
        this.setDefaultCursor()
      }
      return true
    }

    if (isStraightenMode()) {
      // Escape disarms the one-shot straighten tool.
      setStraightenMode(false)
      this.setDefaultCursor()
      return true
    }

    if (isCurveCutMode()) {
      // Escape disarms the one-shot curve-aware cut tool.
      setCurveCutMode(false)
      this.setDefaultCursor()
      return true
    }

    if (isCutMode()) {
      // Escape disarms the one-shot cut tool.
      setCutMode(false)
      this.setDefaultCursor()
      return true
    }

    if (markedCount() > 0) {
      // Escape clears the batch-delete selection (redraw via the subscription).
      // Marks left on lines that no longer exist (an undone copy) are dropped
      // too, but do not use up the key.
      const shown = markedLineIds(this.state, this.state.user.select.item)
      clearMarked()
      if (shown.length > 0) {
        return true
      }
    }

    if (isFreeformActive()) {
      // Escape disarms the freeform tool and drops any in-progress lasso.
      resetFreeform()
      this.setDefaultCursor()
      return true
    }

    return false
  }

  /**
   * Whether a bare-letter shortcut may run for this event.
   *
   * False while typing in a text field, where the letter is real input, and
   * while a line is being drawn or a delete-segment preview is pending, where
   * the geometry is not settled.
   *
   * @param e the keyboard event
   */
  private canRunShortcut(e: KeyboardEvent): boolean {
    const target = e.target as HTMLElement | null
    const typing =
      target !== null &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
    const blocked =
      Session.label2dList.isDrawingInProgress() ||
      getSegmentDeletePhase() === "preview"
    return !typing && !blocked
  }

  /**
   * Run whichever carried line or armed one-shot tool owns this click.
   *
   * @param mousePos the click position in image coordinates
   * @param altKey whether Alt is held (Measure: do not snap)
   * @returns true when the click was consumed
   */
  private handleArmedTool(mousePos: Vector2D, altKey: boolean): boolean {
    if (isGrabbing()) {
      // A carried line (W/E) drops on the next click.
      this.dropGrabbedLine()
      return true
    }
    if (isMeasureMode()) {
      this.handleMeasure(mousePos, altKey)
      return true
    }
    if (isStraightenMode()) {
      this.handleStraighten(mousePos)
      return true
    }
    if (isSimplifyMode()) {
      this.handleSimplify(mousePos)
      return true
    }
    const stampAction = getStampCanvasClickAction({
      previewing: isPreviewing(),
      evenSpacing: getStampOptions().evenSpacing,
      armed: isStampMode()
    })
    if (stampAction === StampCanvasClickAction.PLACE_MANUAL) {
      // Manual mode: each click drops a mark where it lands rather than
      // committing, so a run can be built up one paint stripe at a time.
      this.addManualMark(mousePos)
      return true
    }
    if (stampAction === StampCanvasClickAction.IGNORE_PREVIEW) {
      // Even-spacing previews are panel-controlled. Clicking the image while
      // tuning must never write labels or start another gesture.
      return true
    }
    if (isDisjointMode()) {
      this.handleDisjoint(mousePos)
      return true
    }
    if (isArcMode()) {
      this.handleArcPick(mousePos)
      return true
    }
    if (isCaptureMode()) {
      this.handleCapture(mousePos)
      return true
    }
    if (stampAction === StampCanvasClickAction.PICK_GUIDE) {
      this.handleStamp(mousePos)
      return true
    }
    return false
  }

  /**
   * Capture the mark under the cursor as a reusable stamp template.
   *
   * @param mousePos the click position in image coordinates
   */
  private handleCapture(mousePos: Vector2D): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    const template = captureMarkAt(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      `Mark ${getTemplates().length + 1}`,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    setCaptureMode(false)
    this.setDefaultCursor()
    if (template === null) {
      alert(Severity.WARNING, "Hover a mark, then click to save it as a shape.")
      return
    }
    addTemplate(template)
    // Select it straight away: capturing is almost always followed by using it.
    setStampOptions({
      ...getStampOptions(),
      template: StampTemplate.CUSTOM,
      custom: template
    })
    alert(Severity.INFO, `Saved "${template.name}" — pick it in the stamp bar.`)
    this.forceUpdate()
  }

  /**
   * Pick the line under the cursor as the stamp guide and start previewing.
   *
   * Nothing is written yet: the marks are drawn as a preview so the spacing and
   * angle can be tuned before committing.
   *
   * @param mousePos the click position in image coordinates
   */
  private handleStamp(mousePos: Vector2D): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    const guideId = findGuideLine(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    if (guideId === null) {
      alert(
        Severity.WARNING,
        "Hover a line, then click to preview marks along it."
      )
      return
    }
    startPreview(guideId)
    this.setDefaultCursor()
    this.redraw()
  }

  /**
   * Handle undo/redo for manually placed marks.
   *
   * @param e the keyboard event
   * @returns true when a placement was undone or redone
   */
  private handlePlacementUndo(e: KeyboardEvent): boolean {
    if (!e.ctrlKey && !e.metaKey) {
      return false
    }
    const key = e.key.toLowerCase()
    if (key === "z" && !e.shiftKey) {
      return undoPositions()
    }
    if (key === "y" || (key === "z" && e.shiftKey)) {
      return redoPositions()
    }
    return false
  }

  /**
   * Record a manually placed mark at the click.
   *
   * The click is stored as a distance along the guide, so the mark stays put if
   * the guide is later reshaped. Clicking an existing mark removes it, which
   * makes correcting a misplaced one a single click rather than an undo.
   *
   * @param mousePos the click position in image coordinates
   */
  private addManualMark(mousePos: Vector2D): void {
    const guideId = getPreviewGuide()
    if (guideId === null) {
      return
    }
    const state = this.state
    const itemIndex = state.user.select.item
    const guide = state.task.items[itemIndex]?.labels[guideId]
    if (guide === undefined) {
      return
    }
    const points = (
      guide.shapes
        .map((id) => state.task.items[itemIndex].shapes[id])
        .filter((shape) => shape !== undefined) as PathPoint2DType[]
    ).map((p) => ({ x: p.x, y: p.y, pointType: p.pointType }))
    const hit = projectToPath(points, mousePos)
    if (hit === null) {
      return
    }
    const options = getStampOptions()
    // A click within half a period of an existing mark toggles it off.
    const nearby = options.positions.findIndex(
      (d) => Math.abs(d - hit.distance) < Math.max(8, options.length / 2)
    )
    const positions =
      nearby >= 0
        ? options.positions.filter((_, i) => i !== nearby)
        : [...options.positions, hit.distance].sort((a, b) => a - b)
    setPositions(positions)
  }

  /**
   * Write the previewed marks to the annotation and end the preview.
   */
  private commitStampPreview(): void {
    const guideId = getPreviewGuide()
    if (guideId === null) {
      return
    }
    // Replace the previous run's marks, so applying again after changing a
    // setting adjusts the stamp instead of stacking a second set on top.
    const result = commitStamp(guideId, getStampOptions(), getAppliedIds())
    if (result.count > 0) {
      setAppliedIds(result.labelIds ?? [])
      alert(Severity.INFO, `${result.count} marks placed — adjust or Done.`)
    } else {
      alert(Severity.WARNING, "That line is too short to stamp marks along.")
    }
    this.redraw()
  }

  /**
   * Close the stamp preview, keeping whatever was last applied.
   */
  private finishStampPreview(): void {
    endPreview()
    this.setDefaultCursor()
    this.redraw()
  }

  /**
   * Simplify the line nearest the cursor.
   *
   * @param mousePos the click position in image coordinates
   */
  private handleSimplify(mousePos: Vector2D): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    const result = performSimplify(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      undefined,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    if (result === "simplified") {
      setSimplifyMode(false)
      this.setDefaultCursor()
    } else if (result === "nothing-to-do") {
      alert(Severity.INFO, "That line has no redundant vertices.")
    }
  }

  /**
   * Pick up the hovered line so it follows the cursor.
   *
   * @param mode whether the drop moves the original or leaves a copy
   */
  private grabHoveredLine(mode: GrabMode): void {
    if (
      this._lastMousePos === null ||
      this._pointerOutsideImage ||
      this.controlContext === null ||
      isGrabbing() ||
      // Move/copy bypasses track semantics, like freeform and Ctrl-mark.
      this.state.task.config.tracking
    ) {
      return
    }
    this.updateViewport(false)
    const config = this.state.user.viewerConfigs[
      this.props.id
    ] as ImageViewerConfigType
    // Any line within CUT_CLICK_RADIUS_PX of the cursor can be grabbed, as
    // before the geometry picker replaced findGrabbableLabel.
    const [index] = this._labelList.pickPolyline(
      this._lastMousePos,
      this.controlContext,
      config.lineWidthMultiplier ?? 1,
      config.showCurvesOnly === true,
      true,
      2 * CUT_CLICK_RADIUS_PX
    )
    const label = this._labelList.labelList[index]
    // With lines marked, W/E over a marked line (or over no line) carry the
    // whole marked set. Over an unmarked line they carry that one line, as
    // before.
    const marked = markedLineIds(this.state, this.state.user.select.item)
    if (marked.length > 0 && (label === undefined || isMarked(label.labelId))) {
      this.grabMarkedSet(mode, this._lastMousePos)
      return
    }
    if (label === undefined) {
      alert(
        Severity.WARNING,
        "Hover a line first, then press W to move it or E to copy it."
      )
      return
    }
    // Measure only reads: it closes when a line is picked up, so Esc goes to
    // the carry and the click drops the line.
    setMeasureMode(false)
    startGrab(
      label.labelId,
      this.state.user.select.item,
      mode,
      this._lastMousePos.x,
      this._lastMousePos.y
    )
    this.setCursor(GRAB_CURSOR)
  }

  /**
   * Pick up every marked line so the set follows the cursor; a click drops it
   * (one undo step), Escape cancels.
   *
   * @param mode whether the drop moves the originals or leaves copies
   * @param from the pick-up point (image frame)
   */
  private grabMarkedSet(mode: GrabMode, from: Vector2D): void {
    if (isGrabbing() || this.state.task.config.tracking) {
      return
    }
    const itemIndex = this.state.user.select.item
    const marked = markedLineIds(this.state, itemIndex)
    if (marked.length === 0) {
      return
    }
    // Start clean: an armed tool (the rectangle select, typically, just used
    // to mark the set) would otherwise take the drop click. Marks are kept.
    disarmOneShotTools()
    startGrab(marked[0], itemIndex, mode, from.x, from.y, marked)
    this.setCursor(GRAB_CURSOR)
  }

  /**
   * Set the line type of every marked line (one undo step) and say so.
   *
   * @param categoryIndex the category index
   */
  private applyCategoryToMarked(categoryIndex: number): void {
    const name = this.state.task.config.categories[categoryIndex]
    applyCategoryToMarked(categoryIndex, categoryDisplayName(name))
  }

  /**
   * Drop the carried line at the cursor.
   */
  private dropGrabbedLine(): void {
    const grab = endGrab()
    this.setDefaultCursor()
    if (grab === null) {
      return
    }
    commitGrab(grab)
  }

  /**
   * Straighten the single curve nearest the cursor.
   *
   * The keyboard equivalent of the straighten toolbar button, sharing its
   * executor so both behave identically. Deliberately per-curve, not
   * whole-line: merged lines hold several curve groups in ONE label, so a
   * whole-line straighten there wipes out every curve at once — which reads as
   * "it straightened both lines". Press A again to straighten the next curve.
   */
  private straightenSelection(): void {
    if (this._lastMousePos === null) {
      return
    }
    const config = this.state.user.viewerConfigs[this.props.id]
    const result = performStraighten(
      this._lastMousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    if (result !== "straightened") {
      alert(
        Severity.WARNING,
        "Hover a curved segment, then press A to straighten it."
      )
    }
  }

  /**
   * Straighten the curve nearest a click and report the outcome.
   *
   * A successful straighten disarms the one-shot tool; a miss keeps it armed
   * so the user can re-aim.
   *
   * @param mousePos the click position in image coordinates
   */
  private handleStraighten(mousePos: Vector2D): void {
    const config = this.state.user.viewerConfigs[this.props.id]
    const result = performStraighten(
      mousePos,
      CUT_CLICK_RADIUS_PX / this.displayToImageRatio,
      {
        hideLabels: config.hideLabels,
        hiddenLabelTypes:
          config.hiddenLabelTypes !== undefined ? config.hiddenLabelTypes : [],
        hiddenCategories:
          config.hiddenCategories !== undefined ? config.hiddenCategories : []
      }
    )
    if (result === "straightened") {
      setStraightenMode(false)
      this.setDefaultCursor()
    } else {
      alert(Severity.WARNING, "Click a curved segment to straighten it.")
    }
  }

  /**
   * Callback function when key is up
   *
   * @param {KeyboardEvent} e - event
   */
  public onKeyUp(e: KeyboardEvent): void {
    // A press recorded before reconnection can be released during the freeze.
    const { key, code } = e
    recordKeyUp(key, code)
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this._keyDownMap[key]
    this._labelHandler.onKeyUp(e)
    if (this.checkFreeze()) {
      return
    }

    if (key === Key.CONTROL || key === Key.META) {
      // Control or command
      this.setDefaultCursor()
    }
    if (key === Key.ALT) {
      this.refreshMeasureCursor(e.altKey)
    }
    this._labelList.onDrawableUpdate()
  }

  /**
   * notify state is updated
   *
   * @param state
   */
  public updateState(state: State): void {
    if (this.display !== this.props.display) {
      this._resizeObserver?.disconnect()
      this.display = this.props.display
      this._sizeDirty = true
      if (this.display !== null) this._resizeObserver?.observe(this.display)
      this.forceUpdate()
    }
    if (this._cutItemIndex !== state.user.select.item) {
      // Navigating to another image disarms the cut tools.
      if (this._cutItemIndex !== -1) {
        disarmOneShotTools()
        clearMarked()
      }
      this._cutItemIndex = state.user.select.item
    }
    this._labelHandler.updateState(state)
  }

  /**
   * Get the mouse position on the canvas in the image coordinates.
   *
   * @param {MouseEvent | WheelEvent} e: mouse event
   * @param e
   * @return {Vector2D}
   * mouse position (x,y) on the canvas
   */
  private getMousePos(e: { clientX: number; clientY: number }): Vector2D {
    this.updateViewport(false)
    if (this.labelCanvas === null || this._viewport === null) {
      this._pointerOutsideImage = true
      return new Vector2D(0, 0)
    }
    const rect = this.labelCanvas.getBoundingClientRect()
    const point = viewportToImage(
      new Vector2D(e.clientX - rect.left, e.clientY - rect.top),
      this._viewport,
      false
    )
    const view = this._viewport
    this._pointerOutsideImage =
      point.x < 0 ||
      point.y < 0 ||
      point.x > view.imageWidth ||
      point.y > view.imageHeight
    point.x = Math.max(0, Math.min(view.imageWidth, point.x))
    point.y = Math.max(0, Math.min(view.imageHeight, point.y))
    return point
  }

  /** Geometry picking is independent of antialiasing and backing resolution. */
  private fetchHandleId(mousePos: Vector2D): number[] {
    if (
      this.controlContext === null ||
      this._viewport === null ||
      this._pointerOutsideImage
    )
      return [-1, 0]
    const config = this.state.user.viewerConfigs[
      this.props.id
    ] as ImageViewerConfigType
    const hit = this._labelList.pickPolyline(
      mousePos,
      this.controlContext,
      config.lineWidthMultiplier ?? 1,
      config.showCurvesOnly === true
    )
    if (!this._labelList.hasColorControls) return hit

    // Other drawable types retain their existing color-based controls. Never
    // fall back to a polyline's wider control stroke after a geometry miss.
    const probe = imageToViewport(mousePos, this._viewport).scale(
      this._pixelRatio
    )
    const x = Math.floor(probe.x)
    const y = Math.floor(probe.y)
    if (
      this.controlCanvas === null ||
      x < 0 ||
      y < 0 ||
      x >= this.controlCanvas.width ||
      y >= this.controlCanvas.height
    )
      return hit
    // Read a real 4x4 tile: imageDataToHandleId takes the most common color,
    // which rejects antialiased edge pixels that decode to the wrong id.
    // getImageData returns transparent pixels for any part past the edge.
    const data = this.controlContext.getImageData(x, y, 4, 4).data
    const fallback = imageDataToHandleId(data)
    const label = this._labelList.labelList[fallback[0]]
    if (label === undefined || label instanceof Polygon2D) return hit
    // Non-polyline controls share the original global paint order.
    return fallback[0] > hit[0] ? fallback : hit
  }

  /** Set up each context once; refs stay stable through view updates. */
  private updateCanvas(canvas: HTMLCanvasElement, isControl: boolean): void {
    const context = canvas.getContext(
      "2d",
      isControl ? { willReadFrequently: true } : undefined
    )
    if (context === null) return
    if (isControl) {
      this.controlCanvas = canvas
      this.controlContext = context
    } else {
      this.labelCanvas = canvas
      this.labelContext = context
    }
    this.redraw()
  }

  /** Refresh view geometry; pan and zoom never reallocate annotation buffers. */
  private updateViewport(resize: boolean = true): void {
    const config = this.state.user.viewerConfigs[this.props.id] as
      | ImageViewerConfigType
      | undefined
    if (this.display === null || config === undefined) return
    const item = this.state.user.select.item
    if (!isFrameLoaded(this.state, item, config.sensor)) {
      this._viewport = null
      return
    }
    // Reading the container's size forces a layout, so avoid it on every pan
    // frame: re-measure only when the ResizeObserver reported a change, the
    // display density changed, or no size is known yet (or there is no
    // ResizeObserver to tell us).
    const measure =
      resize &&
      (this._sizeDirty ||
        this._resizeObserver === null ||
        this.canvasWidth <= 0 ||
        this.canvasHeight <= 0 ||
        currentDevicePixelRatio() !== this._allocatedDpr)
    if (measure) {
      const rect = this.display.getBoundingClientRect()
      this.canvasWidth = rect.width
      this.canvasHeight = rect.height
    }
    if (this.canvasWidth <= 0 || this.canvasHeight <= 0) return
    const image = getCurrentImageSize(this.state, this.props.id)
    if (image.width <= 0 || image.height <= 0) return
    this._viewport = makeViewportTransform(
      this.canvasWidth,
      this.canvasHeight,
      image.width,
      image.height,
      config
    )
    this.displayToImageRatio = this._viewport.scale
    this._labelList.setDisplayScale(this.displayToImageRatio, config)
    if (!measure) return
    this._sizeDirty = false
    this._allocatedDpr = currentDevicePixelRatio()
    this._pixelRatio = Math.min(
      this._allocatedDpr,
      MAX_CANVAS_DIMENSION / Math.max(this.canvasWidth, this.canvasHeight)
    )
    const width = Math.ceil(this.canvasWidth * this._pixelRatio)
    const height = Math.ceil(this.canvasHeight * this._pixelRatio)
    for (const canvas of [this.labelCanvas, this.controlCanvas]) {
      if (canvas === null) continue
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      // Preserve an exact backing/CSS ratio with fractional pane dimensions.
      // The subpixel excess is clipped by the viewer's viewport wrapper.
      canvas.style.width = width / this._pixelRatio + "px"
      canvas.style.height = height / this._pixelRatio + "px"
      canvas.style.left = "0px"
      canvas.style.top = "0px"
    }
  }
}

/** The window's device pixel ratio, or 1 where it is not reported. */
function currentDevicePixelRatio(): number {
  return window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
}

const styledCanvas = withStyles(label2dViewStyle, { withTheme: true })(
  Label2dCanvas
)
export default connect(mapStateToDrawableProps)(styledCanvas)
