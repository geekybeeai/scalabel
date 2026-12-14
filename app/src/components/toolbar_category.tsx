import {
  Checkbox,
  IconButton,
  ListItemText,
  ListItem,
  Slider
} from "@material-ui/core"
import FormControl from "@material-ui/core/FormControl"
import { withStyles } from "@material-ui/core/styles"
import TreeView from "@material-ui/lab/TreeView"
import TreeItem from "@material-ui/lab/TreeItem"
import ExpandMoreIcon from "@material-ui/icons/ExpandMore"
import ChevronRightIcon from "@material-ui/icons/ChevronRight"
import RefreshIcon from "@material-ui/icons/Refresh"
import * as React from "react"

import { changeSelect } from "../action/common"
import { changeSelectedLabelsCategories } from "../action/select"
import { markedCount } from "../common/multi_delete_state"
import { dispatch, getState } from "../common/session"
import { applyCategoryToMarked } from "../drawable/2d/multi_edit"
import { getColorByCategory } from "../drawable/util"
import { categoryStyle } from "../styles/label"
import { Component } from "./component"
import { Category } from "../types/state"

/**
 * Display-name overrides for category keys. The data keeps the canonical
 * names (e.g. "continuous_white_line") so the annotation JSON / round-trip
 * is unchanged; only the sidebar label is shortened. Falls back to the raw
 * name when a category isn't listed here.
 */
const CATEGORY_DISPLAY_NAME: { [name: string]: string } = {
  continuous_white_line: "continuous_line",
  dashed_white_line: "dashed_line",
  bike_lane_line: "bike_lane",
  cat_track_line: "cat_track",
  elephant_track_line: "elephant_track"
}

/**
 * Map a canonical category name to its sidebar display label.
 *
 * @param name canonical category name from the config
 */
export function categoryDisplayName(name: string): string {
  return CATEGORY_DISPLAY_NAME[name] ?? name
}

/**
 * Lines marked on the canvas (Ctrl+click, lasso, rectangle) all take the
 * picked line type, as one undo step. Runs before the selected-line change so
 * the undo record holds the marked lines' old types.
 *
 * @param categoryIndex the picked category index
 */
function applyToMarked(categoryIndex: number): void {
  if (markedCount() === 0) {
    return
  }
  const name = getState().task.config.categories[categoryIndex]
  applyCategoryToMarked(
    categoryIndex,
    categoryDisplayName(name !== undefined ? name : String(categoryIndex))
  )
}

/**
 * This is the handleChange function of MultipleSelect
 * that change the set the state of MultipleSelect.
 *
 * @param _event
 * @param categoryIndex
 */
function handleChange(
  _event: React.MouseEvent<HTMLElement>,
  categoryIndex: number | null
): void {
  if (categoryIndex !== null) {
    dispatch(changeSelect({ category: categoryIndex }))
    applyToMarked(categoryIndex)

    // If any labels are currently selected, update their category too
    const state = getState()
    const selectedLabels = state.user.select.labels
    const hasSelected = Object.values(selectedLabels).some(
      (ids) => ids.length > 0
    )
    if (hasSelected) {
      dispatch(changeSelectedLabelsCategories(state, [categoryIndex]))
    }
  }
}

/**
 * This is the nodeSelect function of TreeView
 * that change the set the state of TreeView.
 *
 * @param _event
 * @param categoryIndex
 */
function handleTreeSelect(
  _event: React.ChangeEvent<{}>,
  categoryIndex: string[]
): void {
  if (categoryIndex.includes("NotLeaf")) {
    return
  }
  const catIdx = Number(categoryIndex)
  dispatch(changeSelect({ category: catIdx }))
  applyToMarked(catIdx)

  // If any labels are currently selected, update their category too
  const state = getState()
  const selectedLabels = state.user.select.labels
  const hasSelected = Object.values(selectedLabels).some(
    (ids) => ids.length > 0
  )
  if (hasSelected) {
    dispatch(changeSelectedLabelsCategories(state, [catIdx]))
  }
}

/**
 * Create a map for quick lookup of category data
 *
 * @param categories the categories from config file
 * returns a map from category value to its index
 */
function getCategoryMap(categories: string[]): { [key: string]: number } {
  const categoryNameMap: { [key: string]: number } = {}
  for (let catInd = 0; catInd < categories.length; catInd++) {
    // Map category names to their indices
    const category = categories[catInd]
    categoryNameMap[category] = catInd
  }
  return categoryNameMap
}

interface ClassType {
  /** root of the category selector */
  root: string
  /** form control tag */
  formControl: string
  /** primary for ListItemText */
  primary: string
  /** button style */
  button: string
  /** button group style */
  buttonGroup: string
  /** tree view style */
  treeView: string
  /** tree item root style */
  treeItemRoot: string
  /** tree item iconcontainer style */
  treeItemIconContainer: string
  /** tree item content style */
  treeItemContent: string
  /** tree item group style */
  treeItemGroup: string
  /** tree item label style */
  treeItemLabel: string
  /** tree item label text style */
  treeItemLabelText: string
  /** tree item first-level outline */
  treeItemOutline: string
}

interface Props {
  /** categories of MultipleSelect */
  categories: string[] | null
  /** tree categories of MultipleSelect */
  treeCategories: Category[] | null
  /** styles of MultipleSelect */
  classes: ClassType
  /** header text of MultipleSelect */
  headerText: string
  /** indices of categories currently hidden on the canvas */
  hiddenCategories?: number[]
  /** toggle visibility of a single category by index */
  onToggleCategoryVisibility?: (index: number) => void
  /** toggle visibility of all categories at once */
  onToggleAllCategoryVisibility?: () => void
  /** whether category tags are shown on the canvas */
  showTags?: boolean
  /** toggle whether category tags are shown on the canvas */
  onToggleTags?: () => void
  /** whether only curved parts of lines are displayed on the canvas */
  showCurvesOnly?: boolean
  /** toggle curves-only display */
  onToggleCurvesOnly?: () => void
  /** whether the underlying image is shown on the canvas */
  showImage?: boolean
  /** toggle the underlying image */
  onToggleImage?: () => void
  /** opacity of the underlying image, 0-1 */
  imageOpacity?: number
  /** image brightness multiplier, 1 = unchanged */
  imageBrightness?: number
  /** image contrast multiplier, 1 = unchanged */
  imageContrast?: number
  /** change the opacity of the underlying image */
  onImageOpacityChange?: (opacity: number) => void
  /** called when the brightness slider moves */
  onImageBrightnessChange?: (brightness: number) => void
  /** called when the contrast slider moves */
  onImageContrastChange?: (contrast: number) => void
}

/**
 * Function to create a tree-level category select menu
 *
 * @param treeCategory
 * @param categoryNameMap
 * @param treeLevel
 * @param classes
 * @param hiddenCategories
 * @param onToggleVisibility
 */
function renderTreeCategory(
  treeCategory: Category,
  categoryNameMap: { [key: string]: number },
  treeLevel: number,
  classes: ClassType,
  hiddenCategories: number[],
  onToggleVisibility?: (index: number) => void
): JSX.Element {
  const isLeaf: boolean = !Array.isArray(treeCategory.subcategories)
  const nodeId = isLeaf
    ? categoryNameMap[treeCategory.name].toString()
    : treeCategory.name + "-" + treeLevel.toString() + "-NotLeaf"
  const catIdx = isLeaf ? categoryNameMap[treeCategory.name] : -1
  const rgb = getColorByCategory(catIdx, treeCategory.name)
  const swatchColor = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
  return (
    <TreeItem
      key={treeCategory.name}
      nodeId={nodeId}
      label={
        <div
          className={classes.treeItemLabelText}
          style={{ display: "flex", alignItems: "center", minWidth: 0 }}
        >
          {isLeaf && (
            <span
              // Solid swatch matching the colour this category's lines use.
              title={`Line colour for ${treeCategory.name}`}
              style={{
                display: "inline-block",
                width: 14,
                height: 14,
                flexShrink: 0,
                marginRight: 6,
                borderRadius: 2,
                border: "1px solid rgba(255, 255, 255, 0.5)",
                background: swatchColor
              }}
            />
          )}
          <span
            style={{
              flex: 1,
              minWidth: 0,
              wordBreak: "break-word"
            }}
          >
            {categoryDisplayName(treeCategory.name)}
          </span>
          {isLeaf && onToggleVisibility !== undefined && (
            <Checkbox
              size="small"
              checked={!hiddenCategories.includes(catIdx)}
              // Stop the click from selecting this tree node as the active
              // draw category — the checkbox only toggles canvas visibility.
              onClick={(e) => {
                e.stopPropagation()
                onToggleVisibility(catIdx)
              }}
              onMouseDown={(e) => e.stopPropagation()}
              title={`Toggle visibility of ${treeCategory.name}`}
              style={{ padding: 2, color: "inherit", flexShrink: 0 }}
            />
          )}
        </div>
      }
      classes={{
        root: classes.treeItemRoot,
        iconContainer: classes.treeItemIconContainer,
        content: classes.treeItemContent,
        group: classes.treeItemGroup,
        label: classes.treeItemLabel
      }}
      className={treeLevel === 0 ? classes.treeItemOutline : undefined}
    >
      {Array.isArray(treeCategory.subcategories)
        ? treeCategory.subcategories.map((category) =>
            renderTreeCategory(
              category,
              categoryNameMap,
              treeLevel + 1,
              classes,
              hiddenCategories,
              onToggleVisibility
            )
          )
        : null}
    </TreeItem>
  )
}

/**
 * This is a multipleSelect component that displays
 * all the categories as a list.
 */
class MultipleSelect extends Component<Props> {
  /**
   * One display-toggle cell (checkbox + label) of the 2x2 toggle grid.
   *
   * @param label the visible label text
   * @param title the checkbox tooltip
   * @param checked the current checkbox value
   * @param onChange the toggle callback
   * @param indeterminate optional indeterminate state for the checkbox
   */
  private renderToggleCell(
    label: string,
    title: string,
    checked: boolean,
    onChange: () => void,
    indeterminate?: boolean
  ): JSX.Element {
    return (
      <div style={{ display: "flex", alignItems: "center", minHeight: 24 }}>
        <Checkbox
          size="small"
          checked={checked}
          indeterminate={indeterminate}
          onChange={onChange}
          title={title}
          style={{ padding: 2, color: "inherit" }}
        />
        <span style={{ fontSize: 12, opacity: 0.75 }}>{label}</span>
      </div>
    )
  }

  /**
   * Render the category in a list
   *
   * @param categories
   * @param treeCategories
   * @param classes
   * @param headerText
   */
  public renderCategory(
    categories: string[],
    treeCategories: Category[] | null,
    classes: ClassType,
    headerText: string
  ): JSX.Element {
    const categoryNameMap = getCategoryMap(categories)
    return (
      <>
        <FormControl className={classes.formControl}>
          <ListItem
            dense
            disableGutters
            className={classes.primary}
            style={{ paddingLeft: 5 }}
          >
            <ListItemText
              classes={{ primary: classes.primary }}
              primary={headerText}
            />
          </ListItem>
          {treeCategories !== null ? (
            <TreeView
              onNodeSelect={handleTreeSelect}
              defaultCollapseIcon={<ExpandMoreIcon />}
              defaultExpandIcon={<ChevronRightIcon />}
              className={classes.treeView}
            >
              {treeCategories.map((category) =>
                renderTreeCategory(
                  category,
                  categoryNameMap,
                  0,
                  classes,
                  this.props.hiddenCategories ?? [],
                  this.props.onToggleCategoryVisibility
                )
              )}
            </TreeView>
          ) : (
            <div className={classes.buttonGroup}>
              {categories.map((name: string, index: number) => {
                const hidden = (this.props.hiddenCategories ?? []).includes(
                  index
                )
                const selected = getState().user.select.category === index
                const rgb = getColorByCategory(index, name)
                const swatchColor = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
                return (
                  <div
                    key={`category-${name}`}
                    // Clicking the row selects this category as the active draw
                    // category (mirrors the old ToggleButton behaviour).
                    onClick={(e) => handleChange(e, index)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      minHeight: 24,
                      padding: "1px 4px",
                      border: "1px solid rgba(255, 255, 255, 0.23)",
                      marginTop: index === 0 ? 0 : -1,
                      cursor: "pointer",
                      fontSize: 12,
                      lineHeight: 1.15,
                      background: selected
                        ? "rgba(25, 118, 210, 0.4)"
                        : "transparent"
                    }}
                  >
                    <span
                      // Solid swatch showing the colour this category's lines
                      // are drawn in on the canvas.
                      title={`Line colour for ${name}`}
                      style={{
                        display: "inline-block",
                        width: 14,
                        height: 14,
                        flexShrink: 0,
                        marginRight: 6,
                        borderRadius: 2,
                        border: "1px solid rgba(255, 255, 255, 0.5)",
                        background: swatchColor
                      }}
                    />
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        wordBreak: "break-word"
                      }}
                    >
                      {categoryDisplayName(name)}
                    </span>
                    {this.props.onToggleCategoryVisibility !== undefined && (
                      <Checkbox
                        size="small"
                        checked={!hidden}
                        // Stop the click from also selecting this category as
                        // the active draw category — the checkbox only toggles
                        // canvas visibility.
                        onClick={(e) => {
                          e.stopPropagation()
                          this.props.onToggleCategoryVisibility?.(index)
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                        title={`Toggle visibility of ${name}`}
                        style={{ padding: 2, color: "inherit", flexShrink: 0 }}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {this.props.onToggleAllCategoryVisibility !== undefined && (
            // Display toggles in a 2x2 grid (Show lines / Show Tags on the
            // first row, Curves only / Show image on the second) below the
            // category list. Same box model as a category row (border 1px +
            // padding 4px) so the first checkbox lands on the same column as
            // the category checkboxes.
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                alignItems: "center",
                // Breathing room between the category list and the toggles.
                marginTop: 10,
                padding: "1px 4px",
                border: "1px solid transparent"
              }}
            >
              {this.renderToggleCell(
                "Show lines",
                "Toggle visibility of all lines",
                (this.props.hiddenCategories ?? []).length === 0,
                () => this.props.onToggleAllCategoryVisibility?.(),
                (this.props.hiddenCategories ?? []).length > 0 &&
                  (this.props.hiddenCategories ?? []).length < categories.length
              )}
              {this.props.onToggleTags !== undefined &&
                this.renderToggleCell(
                  "Show Tags",
                  "Toggle category tags on the canvas",
                  this.props.showTags ?? true,
                  () => this.props.onToggleTags?.()
                )}
              {this.props.onToggleCurvesOnly !== undefined &&
                this.renderToggleCell(
                  "Curves only",
                  "Show only the curved parts of lines",
                  this.props.showCurvesOnly ?? false,
                  () => this.props.onToggleCurvesOnly?.()
                )}
              {this.props.onToggleImage !== undefined &&
                this.renderToggleCell(
                  "Show image",
                  "Toggle the underlying image (Space)",
                  this.props.showImage ?? true,
                  () => this.props.onToggleImage?.()
                )}
            </div>
          )}
          {this.renderImageSliders()}
        </FormControl>
      </>
    )
  }

  /**
   * Render the image adjustment sliders (opacity, brightness, contrast).
   *
   * Extracted from the category render so that method stays within its size
   * limit; these controls are independent of the category list.
   */
  private renderImageSliders(): React.ReactNode {
    const showImage = this.props.showImage ?? true
    return (
      <>
        {this.props.onImageOpacityChange !== undefined &&
          this.renderImageSlider(
            "Image opacity",
            this.props.imageOpacity ?? 1,
            1,
            100,
            "Adjust the opacity of the underlying image",
            (value) => this.props.onImageOpacityChange?.(value),
            !showImage
          )}
        {showImage &&
          this.renderImageSlider(
            "Brightness",
            this.props.imageBrightness ?? 1,
            1,
            200,
            "Adjust image brightness (100 = unchanged)",
            (value) => this.props.onImageBrightnessChange?.(value),
            false
          )}
        {showImage &&
          this.renderImageSlider(
            "Contrast",
            this.props.imageContrast ?? 1,
            1,
            200,
            "Adjust image contrast (100 = unchanged)",
            (value) => this.props.onImageContrastChange?.(value),
            false
          )}
      </>
    )
  }

  /**
   * Render one labelled image-adjustment slider with its own reset button.
   *
   * The reset is per-row rather than a single "reset all" so one adjustment
   * can be undone without discarding the other two. It is disabled while the
   * value already equals its default, which doubles as an at-a-glance
   * indicator of which rows have been touched.
   *
   * @param label the row's caption
   * @param value the current multiplier
   * @param defaultValue the multiplier that counts as untouched
   * @param max slider maximum, as a percentage
   * @param title hover text for the slider
   * @param onChange called with the new multiplier
   * @param disabled whether the row is inert
   */
  private renderImageSlider(
    label: string,
    value: number,
    defaultValue: number,
    max: number,
    title: string,
    onChange: (value: number) => void,
    disabled: boolean
  ): React.ReactNode {
    const isDefault = Math.round(value * 100) === Math.round(defaultValue * 100)
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 8px",
          border: "1px solid transparent"
        }}
      >
        <span style={{ fontSize: 12, opacity: 0.75, whiteSpace: "nowrap" }}>
          {label}
        </span>
        <Slider
          // Percentages on the wire, multipliers in the config: 100 is the
          // untouched image, so the midpoint of a 0-200 range reads as "no
          // change".
          value={Math.round(value * 100)}
          min={0}
          max={max}
          disabled={disabled}
          onChange={(_event, next) => onChange((next as number) / 100)}
          title={title}
        />
        <IconButton
          size="small"
          disabled={disabled || isDefault}
          onClick={() => onChange(defaultValue)}
          title={`Reset ${label.toLowerCase()}`}
          style={{ padding: 2 }}
        >
          <RefreshIcon style={{ fontSize: 16 }} />
        </IconButton>
      </div>
    )
  }

  /**
   * MultipleSelect render function
   */
  public render(): React.ReactNode {
    const { categories } = this.props
    const { treeCategories } = this.props
    const { classes } = this.props
    const { headerText } = this.props
    if (categories === null) {
      return null
    } else {
      return this.renderCategory(
        categories,
        treeCategories,
        classes,
        headerText
      )
    }
  }
}

export const ToolbarCategory = withStyles(categoryStyle, { withTheme: true })(
  MultipleSelect
)
export default ToolbarCategory
