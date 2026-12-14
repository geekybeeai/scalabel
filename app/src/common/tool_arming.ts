/**
 * One place to disarm every one-shot line tool.
 *
 * Each tool keeps its own transient state module, and arming one from the
 * toolbar or the right-click menu used to clear only some of the others. A
 * tool left armed behind a cut then took the next click on the canvas, so the
 * first click of the next line went to that tool instead of starting the
 * line. Arming any tool now starts from this clean state, and a cut leaves
 * nothing else armed.
 */
import { setArcMode } from "./arc_state"
import { setCurveCutMode } from "./curve_cut_state"
import { setCutMode } from "./cut_state"
import { setDisjointMode } from "./disjoint_state"
import { resetFreeform } from "./freeform_select_state"
import { endGrab } from "./grab_move_state"
import { setMeasureMode } from "./measure_state"
import { resetSegmentDelete } from "./segment_delete_state"
import { setSimplifyMode } from "./simplify_state"
import {
  endPreview,
  setCaptureMode,
  setPanelOpen,
  setStampMode
} from "./stamp_state"
import { setStraightenMode } from "./straighten_state"

/**
 * Disarm every one-shot tool and drop its pending picks. Nothing is written
 * to the labels: a stamp preview is discarded (its panel closed) and a carried
 * line snaps back.
 * The batch-delete selection (Ctrl+click marks) is kept.
 */
export function disarmOneShotTools(): void {
  setCutMode(false)
  setCurveCutMode(false)
  setStraightenMode(false)
  setSimplifyMode(false)
  setStampMode(false)
  setPanelOpen(false)
  setCaptureMode(false)
  setArcMode(false)
  setDisjointMode(false)
  endPreview()
  endGrab()
  resetSegmentDelete()
  resetFreeform()
  setMeasureMode(false)
}
