import {
  PageData,
  SelectionHandle,
  ShapeObject,
  StrokeBoundingBox,
  StrokeObject,
  TextObject,
  ImageObject
} from "../types";
import { SelectionEngine } from "./SelectionEngine";
import { PageSpatialIndexRegistry } from "../geometry/PageSpatialIndex";
import { StrokeGeometry } from "../ink/StrokeGeometry";
import { ShapeRecognizer } from "../shape/ShapeRecognizer";

export type SelectionMode =
  | "idle"
  | "drawing_lasso"
  | "moving"
  | "resizing"
  | "rotating";

export interface SelectionControllerCallbacks {
  onSelectionChanged: (hasSelection: boolean) => void;
  onTransformCommitted: (
    pageId: string,
    prevStrokes: StrokeObject[],
    nextStrokes: StrokeObject[],
    prevShapes: ShapeObject[],
    nextShapes: ShapeObject[],
    prevImages?: ImageObject[],
    nextImages?: ImageObject[],
    prevTexts?: TextObject[],
    nextTexts?: TextObject[]
  ) => void;
  onElementsDeleted: (
    pageId: string,
    strokes: StrokeObject[],
    shapes: ShapeObject[],
    texts?: TextObject[],
    images?: ImageObject[]
  ) => void;
  onRequestRedraw: (pageId: string) => void;
  onElementsMovedAcrossPages?: (
    sourcePageId: string,
    targetPageId: string,
    sourceStrokes: StrokeObject[],
    targetStrokes: StrokeObject[],
    sourceShapes: ShapeObject[],
    targetShapes: ShapeObject[],
    sourceImages?: ImageObject[],
    targetImages?: ImageObject[],
    sourceTexts?: TextObject[],
    targetTexts?: TextObject[]
  ) => void;
  onMoveStart?: (sourcePageId: string, bounds: StrokeBoundingBox, clientX?: number, clientY?: number) => void;
}

export class SelectionController {
  private mode: SelectionMode = "idle";
  private activePageId: string | null = null;
  private selectedStrokes: StrokeObject[] = [];
  private selectedShapes: ShapeObject[] = [];
  private selectedTexts: TextObject[] = [];
  private selectedImages: ImageObject[] = [];
  private initialStrokes: StrokeObject[] = [];
  private initialShapes: ShapeObject[] = [];
  private initialTexts: TextObject[] = [];
  private initialImages: ImageObject[] = [];
  private combinedBounds: StrokeBoundingBox | null = null;
  private initialBounds: StrokeBoundingBox | null = null;
  private lassoPoints: { x: number; y: number }[] = [];
  private activeHandle: SelectionHandle | null = null;
  private dragStartPoint: { x: number; y: number } | null = null;
  private currentPreviewCanvas: HTMLCanvasElement | null = null;
  private previewRafId: number | null = null;
  private pendingPreviewAction: (() => void) | null = null;
  private callbacks: SelectionControllerCallbacks;

  constructor(callbacks: SelectionControllerCallbacks) {
    this.callbacks = callbacks;
  }

  private schedulePreview(action: () => void): void {
    this.pendingPreviewAction = action;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame === "undefined") {
      action();
      return;
    }
    if (this.previewRafId === null) {
      this.previewRafId = window.requestAnimationFrame(() => {
        this.previewRafId = null;
        if (this.pendingPreviewAction) {
          const act = this.pendingPreviewAction;
          this.pendingPreviewAction = null;
          act();
        }
      });
    }
  }

  private flushPreview(): void {
    if (this.previewRafId !== null) {
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(this.previewRafId);
      }
      this.previewRafId = null;
    }
    if (this.pendingPreviewAction) {
      const act = this.pendingPreviewAction;
      this.pendingPreviewAction = null;
      act();
    }
  }

  hasSelection(): boolean {
    return (
      this.selectedStrokes.length > 0 ||
      this.selectedShapes.length > 0 ||
      this.selectedTexts.length > 0 ||
      this.selectedImages.length > 0
    );
  }

  isSelectionLocked(): boolean {
    return (
      this.selectedStrokes.some((s) => Boolean(s.locked)) ||
      this.selectedShapes.some((sh) => Boolean(sh.locked)) ||
      this.selectedTexts.some((t) => Boolean(t.locked)) ||
      this.selectedImages.some((img) => Boolean(img.locked))
    );
  }

  getSelectedStrokes(): StrokeObject[] {
    return this.selectedStrokes;
  }

  getSelectedShapes(): ShapeObject[] {
    return this.selectedShapes;
  }

  getSelectedTexts(): TextObject[] {
    return this.selectedTexts;
  }

  getSelectedImages(): ImageObject[] {
    return this.selectedImages;
  }

  getActivePageId(): string | null {
    return this.activePageId;
  }

  getCombinedBounds(): StrokeBoundingBox | null {
    return this.combinedBounds;
  }

  clearSelection(activeCanvas?: HTMLCanvasElement): void {
    this.flushPreview();
    const prevPageId = this.activePageId;
    this.selectedStrokes = [];
    this.selectedShapes = [];
    this.selectedTexts = [];
    this.selectedImages = [];
    this.initialStrokes = [];
    this.initialShapes = [];
    this.initialTexts = [];
    this.initialImages = [];
    this.combinedBounds = null;
    this.initialBounds = null;
    this.mode = "idle";
    this.activePageId = null;

    if (activeCanvas) {
      const ctx = activeCanvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
      }
    }

    if (this.currentPreviewCanvas && this.currentPreviewCanvas !== activeCanvas) {
      const ctx = this.currentPreviewCanvas.getContext("2d");
      ctx?.clearRect(0, 0, this.currentPreviewCanvas.width, this.currentPreviewCanvas.height);
    }
    this.currentPreviewCanvas = null;

    this.callbacks.onSelectionChanged(false);
    if (prevPageId) {
      this.callbacks.onRequestRedraw(prevPageId);
    }
  }

  setSelection(
    pageId: string,
    strokes: StrokeObject[],
    shapes: ShapeObject[],
    activeCanvas?: HTMLCanvasElement,
    texts: TextObject[] = [],
    images: ImageObject[] = []
  ): void {
    this.activePageId = pageId;
    this.selectedStrokes = [...strokes];
    this.selectedShapes = [...shapes];
    this.selectedTexts = [...texts];
    this.selectedImages = [...images];
    this.combinedBounds = SelectionEngine.computeCombinedBoundingBox(
      strokes,
      shapes,
      texts,
      images
    );
    this.mode = "idle";

    if (activeCanvas) {
      const ctx = activeCanvas.getContext("2d");
      if (ctx && this.combinedBounds) {
        ctx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
        this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
      }
    }

    this.callbacks.onSelectionChanged(this.hasSelection());
    this.callbacks.onRequestRedraw(pageId);
  }

  handlePointerDown(
    e: PointerEvent,
    page: PageData,
    activeCanvas: HTMLCanvasElement,
    pageCoords: { x: number; y: number }
  ): void {
    if (e.button !== 0 && e.pointerType === "mouse") {
      return;
    }

    try {
      activeCanvas.setPointerCapture(e.pointerId);
    } catch (err) {
      void err;
    }

    this.dragStartPoint = { x: pageCoords.x, y: pageCoords.y };

    if (this.hasSelection() && this.activePageId === page.id && this.combinedBounds) {
      if (this.isSelectionLocked()) {
        const insideLockedBox =
          pageCoords.x >= this.combinedBounds.minX &&
          pageCoords.x <= this.combinedBounds.maxX &&
          pageCoords.y >= this.combinedBounds.minY &&
          pageCoords.y <= this.combinedBounds.maxY;
        if (insideLockedBox) {
          return;
        }
      } else {
        const hitHandle = SelectionEngine.hitTestHandle(
          this.combinedBounds,
          pageCoords.x,
          pageCoords.y,
          12
        );

        if (hitHandle) {
          this.activeHandle = hitHandle;
          this.mode = hitHandle === "rotate" ? "rotating" : "resizing";
          this.initialBounds = { ...this.combinedBounds };
          this.initialStrokes = this.selectedStrokes.map((s) => ({
            ...s,
            points: s.points.map((p) => ({ ...p }))
          }));
          this.initialShapes = this.selectedShapes.map((sh) => ({
            ...sh,
            geometryData: { ...sh.geometryData }
          }));
          this.initialTexts = this.selectedTexts.map((t) => ({ ...t }));
          this.initialImages = this.selectedImages.map((img) => ({ ...img }));
          return;
        }

        const insideBox =
          pageCoords.x >= this.combinedBounds.minX &&
          pageCoords.x <= this.combinedBounds.maxX &&
          pageCoords.y >= this.combinedBounds.minY &&
          pageCoords.y <= this.combinedBounds.maxY;

        if (insideBox) {
          this.mode = "moving";
          this.initialBounds = { ...this.combinedBounds };
          this.initialStrokes = this.selectedStrokes.map((s) => ({
            ...s,
            points: s.points.map((p) => ({ ...p }))
          }));
          this.initialShapes = this.selectedShapes.map((sh) => ({
            ...sh,
            geometryData: { ...sh.geometryData }
          }));
          this.initialTexts = this.selectedTexts.map((t) => ({ ...t }));
          this.initialImages = this.selectedImages.map((img) => ({ ...img }));
          this.currentPreviewCanvas = activeCanvas;
          this.callbacks.onMoveStart?.(page.id, this.initialBounds, e.clientX, e.clientY);
          return;
        }
      }
    }

    this.clearSelection(activeCanvas);
    this.activePageId = page.id;
    this.currentPreviewCanvas = activeCanvas;
    this.mode = "drawing_lasso";
    this.lassoPoints = [{ x: pageCoords.x, y: pageCoords.y }];
  }

  handlePointerMove(
    activeCanvas: HTMLCanvasElement,
    pageCoords: { x: number; y: number },
    targetPage?: PageData,
    targetCanvas?: HTMLCanvasElement,
    targetPageCoords?: { x: number; y: number }
  ): void {
    if (this.mode === "idle" || !this.dragStartPoint) {
      return;
    }

    if (this.mode === "drawing_lasso") {
      const ctx = activeCanvas.getContext("2d");
      if (!ctx) return;
      this.lassoPoints.push({ x: pageCoords.x, y: pageCoords.y });
      this.renderLassoPath(ctx, activeCanvas);
      return;
    }

    if (this.mode === "moving" && this.initialBounds) {
      const effCanvas = targetCanvas || activeCanvas;
      const effCoords = targetPageCoords || pageCoords;
      const pageWidth = targetPage ? targetPage.dimensions.width : effCanvas.width;
      const pageHeight = targetPage ? targetPage.dimensions.height : effCanvas.height;

      const boxWidth = this.initialBounds.maxX - this.initialBounds.minX;
      const boxHeight = this.initialBounds.maxY - this.initialBounds.minY;
      const offsetMinX = this.initialBounds.minX - this.dragStartPoint.x;
      const offsetMinY = this.initialBounds.minY - this.dragStartPoint.y;

      const rawMinX = effCoords.x + offsetMinX;
      const rawMinY = effCoords.y + offsetMinY;

      let clampedMinX = Math.max(0, Math.min(rawMinX, pageWidth - boxWidth));
      let clampedMinY = Math.max(0, Math.min(rawMinY, pageHeight - boxHeight));
      if (boxWidth > pageWidth) clampedMinX = 0;
      if (boxHeight > pageHeight) clampedMinY = 0;

      const targetBox: StrokeBoundingBox = {
        minX: clampedMinX,
        minY: clampedMinY,
        maxX: clampedMinX + boxWidth,
        maxY: clampedMinY + boxHeight
      };

      this.schedulePreview(() => {
        this.applyPreviewTransform(targetBox, 0);

        if (this.currentPreviewCanvas && this.currentPreviewCanvas !== effCanvas) {
          const prevCtx = this.currentPreviewCanvas.getContext("2d");
          prevCtx?.clearRect(0, 0, this.currentPreviewCanvas.width, this.currentPreviewCanvas.height);
        }
        if (activeCanvas !== effCanvas) {
          const srcCtx = activeCanvas.getContext("2d");
          srcCtx?.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
        }
        this.currentPreviewCanvas = effCanvas;

        const effCtx = effCanvas.getContext("2d");
        if (effCtx) {
          this.renderSelectionOverlay(effCtx, effCanvas, targetBox);
        }
      });
      return;
    }

    if (this.mode === "resizing" && this.initialBounds && this.activeHandle) {
      const ctx = activeCanvas.getContext("2d");
      if (!ctx) return;
      const dx = pageCoords.x - this.dragStartPoint.x;
      const dy = pageCoords.y - this.dragStartPoint.y;
      const pageWidth = targetPage ? targetPage.dimensions.width : activeCanvas.width;
      const pageHeight = targetPage ? targetPage.dimensions.height : activeCanvas.height;
      const targetBox = this.calculateResizedBox(
        this.initialBounds,
        this.activeHandle,
        dx,
        dy,
        pageWidth,
        pageHeight
      );

      this.schedulePreview(() => {
        this.applyPreviewTransform(targetBox, 0);
        this.renderSelectionOverlay(ctx, activeCanvas, targetBox);
      });
      return;
    }

    if (this.mode === "rotating" && this.initialBounds) {
      const ctx = activeCanvas.getContext("2d");
      if (!ctx) return;
      const cx = (this.initialBounds.minX + this.initialBounds.maxX) / 2;
      const cy = (this.initialBounds.minY + this.initialBounds.maxY) / 2;
      const startAngle = Math.atan2(this.dragStartPoint.y - cy, this.dragStartPoint.x - cx);
      const currentAngle = Math.atan2(pageCoords.y - cy, pageCoords.x - cx);
      const angleDelta = currentAngle - startAngle;

      this.schedulePreview(() => {
        this.applyPreviewTransform(this.initialBounds!, angleDelta);
        this.renderSelectionOverlay(ctx, activeCanvas, this.initialBounds!);
      });
      return;
    }
  }

  handlePointerUp(
    e: PointerEvent,
    page: PageData,
    activeCanvas: HTMLCanvasElement,
    targetPage?: PageData,
    targetCanvas?: HTMLCanvasElement
  ): void {
    this.flushPreview();
    try {
      activeCanvas.releasePointerCapture(e.pointerId);
    } catch (err) {
      void err;
    }

    const ctx = activeCanvas.getContext("2d");
    if (this.mode === "drawing_lasso") {
      ctx?.clearRect(0, 0, activeCanvas.width, activeCanvas.height);

      const pathDist = this.calculatePathDistance(this.lassoPoints);
      const isClick = pathDist < 12;

      if (isClick && this.dragStartPoint) {
        const spatialIndex = PageSpatialIndexRegistry.getOrBuild(page);
        const hit = SelectionEngine.hitTestSingleElement(
          page.strokes,
          page.shapes,
          this.dragStartPoint.x,
          this.dragStartPoint.y,
          10,
          page.texts,
          page.images,
          spatialIndex
        );

        if (hit?.stroke) {
          this.selectedStrokes = [hit.stroke];
          this.selectedShapes = [];
          this.selectedTexts = [];
          this.selectedImages = [];
          this.activePageId = page.id;
          this.combinedBounds = { ...hit.stroke.bounds };
          this.callbacks.onSelectionChanged(true);
          this.callbacks.onRequestRedraw(page.id);
          if (ctx) {
            this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
          }
        } else if (hit?.shape) {
          this.selectedStrokes = [];
          this.selectedShapes = [hit.shape];
          this.selectedTexts = [];
          this.selectedImages = [];
          this.activePageId = page.id;
          this.combinedBounds = { ...hit.shape.bounds };
          this.callbacks.onSelectionChanged(true);
          this.callbacks.onRequestRedraw(page.id);
          if (ctx) {
            this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
          }
        } else if (hit?.text) {
          this.selectedStrokes = [];
          this.selectedShapes = [];
          this.selectedTexts = [hit.text];
          this.selectedImages = [];
          this.activePageId = page.id;
          const w = hit.text.width || 100;
          const h = hit.text.height || 30;
          this.combinedBounds = { minX: hit.text.x, minY: hit.text.y, maxX: hit.text.x + w, maxY: hit.text.y + h };
          this.callbacks.onSelectionChanged(true);
          this.callbacks.onRequestRedraw(page.id);
          if (ctx) {
            this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
          }
        } else if (hit?.image) {
          this.selectedStrokes = [];
          this.selectedShapes = [];
          this.selectedTexts = [];
          this.selectedImages = [hit.image];
          this.activePageId = page.id;
          this.combinedBounds = { minX: hit.image.x, minY: hit.image.y, maxX: hit.image.x + hit.image.width, maxY: hit.image.y + hit.image.height };
          this.callbacks.onSelectionChanged(true);
          this.callbacks.onRequestRedraw(page.id);
          if (ctx) {
            this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
          }
        } else {
          this.clearSelection(activeCanvas);
        }
      } else if (this.lassoPoints.length >= 3) {
        const lassoBounds = SelectionEngine.computePolygonBoundingBox(this.lassoPoints);
        const spatialIndex = PageSpatialIndexRegistry.getOrBuild(page);
        const selectedStrokes = spatialIndex
          .queryStrokes(lassoBounds)
          .filter((s) => !s.locked && SelectionEngine.isStrokeSelectedByLasso(s, this.lassoPoints, 0.45, lassoBounds));
        const selectedShapes = spatialIndex
          .queryShapes(lassoBounds)
          .filter((sh) => !sh.locked && SelectionEngine.isShapeSelectedByLasso(sh, this.lassoPoints, lassoBounds));
        const selectedImages = spatialIndex
          .queryImages(lassoBounds)
          .filter((img) => !img.locked && SelectionEngine.isImageSelectedByLasso(img, this.lassoPoints, lassoBounds));
        const selectedTexts = spatialIndex
          .queryTexts(lassoBounds)
          .filter((t) => !t.locked && SelectionEngine.isTextSelectedByLasso(t, this.lassoPoints, lassoBounds));

        if (
          selectedStrokes.length > 0 ||
          selectedShapes.length > 0 ||
          selectedImages.length > 0 ||
          selectedTexts.length > 0
        ) {
          this.selectedStrokes = selectedStrokes;
          this.selectedShapes = selectedShapes;
          this.selectedTexts = selectedTexts;
          this.selectedImages = selectedImages;
          this.activePageId = page.id;
          this.combinedBounds = SelectionEngine.computeCombinedBoundingBox(
            selectedStrokes,
            selectedShapes,
            selectedTexts,
            selectedImages
          );
          this.callbacks.onSelectionChanged(true);
          this.callbacks.onRequestRedraw(page.id);
          if (ctx && this.combinedBounds) {
            this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
          }
        } else {
          this.clearSelection(activeCanvas);
        }
      }

      this.mode = "idle";
      this.lassoPoints = [];
      this.dragStartPoint = null;
      return;
    }

    if (
      (this.mode === "moving" || this.mode === "resizing" || this.mode === "rotating") &&
      this.activePageId &&
      this.initialBounds
    ) {
      const sourcePageId = this.activePageId;
      const effTargetPage = targetPage || page;
      const effCanvas = targetCanvas || activeCanvas;
      const isCrossPage = effTargetPage.id !== sourcePageId && this.mode === "moving";

      this.combinedBounds = SelectionEngine.computeCombinedBoundingBox(
        this.selectedStrokes,
        this.selectedShapes,
        this.selectedTexts,
        this.selectedImages
      );

      if (isCrossPage && this.callbacks.onElementsMovedAcrossPages) {
        if (activeCanvas !== effCanvas) {
          const srcCtx = activeCanvas.getContext("2d");
          srcCtx?.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
        }
        if (this.currentPreviewCanvas && this.currentPreviewCanvas !== effCanvas) {
          const prevCtx = this.currentPreviewCanvas.getContext("2d");
          prevCtx?.clearRect(0, 0, this.currentPreviewCanvas.width, this.currentPreviewCanvas.height);
        }

        this.activePageId = effTargetPage.id;

        this.callbacks.onElementsMovedAcrossPages(
          sourcePageId,
          effTargetPage.id,
          this.initialStrokes,
          this.selectedStrokes,
          this.initialShapes,
          this.selectedShapes,
          this.initialImages,
          this.selectedImages,
          this.initialTexts,
          this.selectedTexts
        );

        const targetCtx = effCanvas.getContext("2d");
        if (targetCtx && this.combinedBounds) {
          targetCtx.clearRect(0, 0, effCanvas.width, effCanvas.height);
          this.renderSelectionOverlay(targetCtx, effCanvas, this.combinedBounds);
        }
      } else {
        this.callbacks.onTransformCommitted(
          this.activePageId,
          this.initialStrokes,
          this.selectedStrokes,
          this.initialShapes,
          this.selectedShapes,
          this.initialImages,
          this.selectedImages,
          this.initialTexts,
          this.selectedTexts
        );

        this.callbacks.onRequestRedraw(this.activePageId);

        const targetCtx = effCanvas.getContext("2d");
        if (targetCtx && this.combinedBounds) {
          targetCtx.clearRect(0, 0, effCanvas.width, effCanvas.height);
          this.renderSelectionOverlay(targetCtx, effCanvas, this.combinedBounds);
        }
      }
    }

    this.mode = "idle";
    this.activeHandle = null;
    this.dragStartPoint = null;
    this.initialBounds = null;
    this.currentPreviewCanvas = null;
  }

  deleteSelection(page: PageData, activeCanvas: HTMLCanvasElement): void {
    if (!this.hasSelection() || this.isSelectionLocked()) {
      return;
    }

    const strokesToDelete = [...this.selectedStrokes];
    const shapesToDelete = [...this.selectedShapes];
    const textsToDelete = [...this.selectedTexts];
    const imagesToDelete = [...this.selectedImages];

    this.clearSelection(activeCanvas);
    this.callbacks.onElementsDeleted(
      page.id,
      strokesToDelete,
      shapesToDelete,
      textsToDelete,
      imagesToDelete
    );
  }

  changeColor(newColor: string, page: PageData, activeCanvas: HTMLCanvasElement): void {
    if (!this.hasSelection() || this.isSelectionLocked()) {
      return;
    }

    const prevStrokes = this.selectedStrokes.map((s) => ({ ...s }));
    const prevShapes = this.selectedShapes.map((sh) => ({ ...sh }));
    const prevTexts = this.selectedTexts.map((t) => ({ ...t }));

    this.selectedStrokes = this.selectedStrokes.map((s) => ({
      ...s,
      color: newColor
    }));

    this.selectedShapes = this.selectedShapes.map((sh) => ({
      ...sh,
      color: newColor
    }));

    this.selectedTexts = this.selectedTexts.map((t) => {
      if (t.isSticky) {
        return { ...t, backgroundColor: newColor };
      }
      return { ...t, color: newColor };
    });

    this.callbacks.onTransformCommitted(
      page.id,
      prevStrokes,
      this.selectedStrokes,
      prevShapes,
      this.selectedShapes,
      undefined,
      undefined,
      prevTexts,
      this.selectedTexts
    );

    if (this.combinedBounds) {
      const ctx = activeCanvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
        this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
      }
    }
  }

  changeWidth(newWidth: number, page: PageData, activeCanvas: HTMLCanvasElement): void {
    if (!this.hasSelection()) {
      return;
    }

    const prevStrokes = this.selectedStrokes.map((s) => ({ ...s }));
    const prevShapes = this.selectedShapes.map((sh) => ({ ...sh }));

    this.selectedStrokes = this.selectedStrokes.map((s) => ({
      ...s,
      width: newWidth,
      bounds: StrokeGeometry.computeBoundingBox(s.points, StrokeGeometry.getBoundsPadding(s.tool, newWidth))
    }));

    this.selectedShapes = this.selectedShapes.map((sh) => ({
      ...sh,
      strokeWidth: newWidth
    }));

    this.combinedBounds = SelectionEngine.computeCombinedBoundingBox(
      this.selectedStrokes,
      this.selectedShapes,
      this.selectedTexts,
      this.selectedImages
    );

    this.callbacks.onTransformCommitted(
      page.id,
      prevStrokes,
      this.selectedStrokes,
      prevShapes,
      this.selectedShapes
    );

    if (this.combinedBounds) {
      const ctx = activeCanvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
        this.renderSelectionOverlay(ctx, activeCanvas, this.combinedBounds);
      }
    }
  }

  private applyPreviewTransform(
    targetBox: StrokeBoundingBox,
    rotationDelta: number
  ): void {
    if (!this.initialBounds) {
      return;
    }

    const origin = this.initialBounds;

    this.selectedStrokes = this.initialStrokes.map((s) => {
      const transformedPoints = s.points.map((p) =>
        SelectionEngine.transformPoint(p, origin, targetBox, rotationDelta)
      );
      return {
        ...s,
        points: transformedPoints,
        bounds: StrokeGeometry.computeBoundingBox(transformedPoints, StrokeGeometry.getBoundsPadding(s.tool, s.width))
      };
    });

    const origW = Math.max(1, origin.maxX - origin.minX);
    const origH = Math.max(1, origin.maxY - origin.minY);
    const targetW = Math.max(1, targetBox.maxX - targetBox.minX);
    const targetH = Math.max(1, targetBox.maxY - targetBox.minY);
    const shapeScaleX = targetW / origW;
    const shapeScaleY = targetH / origH;

    this.selectedShapes = this.initialShapes.map((sh) => {
      const pad = Math.max(4, sh.strokeWidth + (sh.type === "arrow" ? Math.max(10, Math.min(24, sh.strokeWidth * 4)) : 4));
      const newGeometry = { ...sh.geometryData };
      let shapeBounds: StrokeBoundingBox;

      if (
        sh.type === "rectangle" ||
        sh.type === "rounded-rectangle" ||
        sh.type === "diamond" ||
        sh.type === "star" ||
        sh.type === "callout"
      ) {
        const sx = sh.geometryData.x ?? sh.bounds.minX;
        const sy = sh.geometryData.y ?? sh.bounds.minY;
        const sw = sh.geometryData.width ?? Math.max(1, sh.bounds.maxX - sh.bounds.minX);
        const shH = sh.geometryData.height ?? Math.max(1, sh.bounds.maxY - sh.bounds.minY);
        const oldCenter = { x: sx + sw / 2, y: sy + shH / 2 };
        const newCenter = SelectionEngine.transformPoint(
          { x: oldCenter.x, y: oldCenter.y, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        const newW = Math.max(4, sw * shapeScaleX);
        const newH = Math.max(4, shH * shapeScaleY);
        newGeometry.x = newCenter.x - newW / 2;
        newGeometry.y = newCenter.y - newH / 2;
        newGeometry.width = newW;
        newGeometry.height = newH;
        shapeBounds = {
          minX: newGeometry.x - pad,
          minY: newGeometry.y - pad,
          maxX: newGeometry.x + newW + pad,
          maxY: newGeometry.y + newH + pad
        };
      } else if (sh.type === "circle") {
        const oldCx = sh.geometryData.cx ?? (sh.bounds.minX + sh.bounds.maxX) / 2;
        const oldCy = sh.geometryData.cy ?? (sh.bounds.minY + sh.bounds.maxY) / 2;
        const oldR = sh.geometryData.r ?? Math.max(2, (sh.bounds.maxX - sh.bounds.minX) / 2);
        const newCenter = SelectionEngine.transformPoint(
          { x: oldCx, y: oldCy, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        const newR = Math.max(2, oldR * Math.min(shapeScaleX, shapeScaleY));
        newGeometry.cx = newCenter.x;
        newGeometry.cy = newCenter.y;
        newGeometry.r = newR;
        shapeBounds = {
          minX: newCenter.x - newR - pad,
          minY: newCenter.y - newR - pad,
          maxX: newCenter.x + newR + pad,
          maxY: newCenter.y + newR + pad
        };
      } else if (sh.type === "ellipse") {
        const oldCx = sh.geometryData.cx ?? (sh.bounds.minX + sh.bounds.maxX) / 2;
        const oldCy = sh.geometryData.cy ?? (sh.bounds.minY + sh.bounds.maxY) / 2;
        const oldRx = sh.geometryData.rx ?? Math.max(2, (sh.bounds.maxX - sh.bounds.minX) / 2);
        const oldRy = sh.geometryData.ry ?? Math.max(2, (sh.bounds.maxY - sh.bounds.minY) / 2);
        const newCenter = SelectionEngine.transformPoint(
          { x: oldCx, y: oldCy, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        const newRx = Math.max(2, oldRx * shapeScaleX);
        const newRy = Math.max(2, oldRy * shapeScaleY);
        newGeometry.cx = newCenter.x;
        newGeometry.cy = newCenter.y;
        newGeometry.rx = newRx;
        newGeometry.ry = newRy;
        shapeBounds = {
          minX: newCenter.x - newRx - pad,
          minY: newCenter.y - newRy - pad,
          maxX: newCenter.x + newRx + pad,
          maxY: newCenter.y + newRy + pad
        };
      } else if (sh.type === "line" || sh.type === "arrow") {
        const rawX1 = sh.geometryData.x1 ?? sh.geometryData.x ?? sh.bounds.minX;
        const rawY1 = sh.geometryData.y1 ?? ((sh.geometryData.y ?? sh.bounds.minY) + (sh.geometryData.height ?? 0) / 2);
        const rawX2 = sh.geometryData.x2 ?? ((sh.geometryData.x ?? sh.bounds.minX) + (sh.geometryData.width ?? Math.max(1, sh.bounds.maxX - sh.bounds.minX)));
        const rawY2 = sh.geometryData.y2 ?? rawY1;
        const p1 = SelectionEngine.transformPoint(
          { x: rawX1, y: rawY1, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        const p2 = SelectionEngine.transformPoint(
          { x: rawX2, y: rawY2, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        newGeometry.x1 = p1.x;
        newGeometry.y1 = p1.y;
        newGeometry.x2 = p2.x;
        newGeometry.y2 = p2.y;
        shapeBounds = {
          minX: Math.min(p1.x, p2.x) - pad,
          minY: Math.min(p1.y, p2.y) - pad,
          maxX: Math.max(p1.x, p2.x) + pad,
          maxY: Math.max(p1.y, p2.y) + pad
        };
      } else if (sh.type === "triangle") {
        const p1 = SelectionEngine.transformPoint(
          { x: sh.geometryData.x1 ?? sh.bounds.minX, y: sh.geometryData.y1 ?? sh.bounds.maxY, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        const p2 = SelectionEngine.transformPoint(
          { x: sh.geometryData.x2 ?? (sh.bounds.minX + sh.bounds.maxX) / 2, y: sh.geometryData.y2 ?? sh.bounds.minY, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        const p3 = SelectionEngine.transformPoint(
          { x: sh.geometryData.x3 ?? sh.bounds.maxX, y: sh.geometryData.y3 ?? sh.bounds.maxY, pressure: 1, timestamp: 0 },
          origin,
          targetBox,
          rotationDelta
        );
        newGeometry.x1 = p1.x;
        newGeometry.y1 = p1.y;
        newGeometry.x2 = p2.x;
        newGeometry.y2 = p2.y;
        newGeometry.x3 = p3.x;
        newGeometry.y3 = p3.y;
        shapeBounds = {
          minX: Math.min(p1.x, p2.x, p3.x) - pad,
          minY: Math.min(p1.y, p2.y, p3.y) - pad,
          maxX: Math.max(p1.x, p2.x, p3.x) + pad,
          maxY: Math.max(p1.y, p2.y, p3.y) + pad
        };
      } else {
        shapeBounds = { ...targetBox };
      }

      return {
        ...sh,
        geometryData: newGeometry,
        bounds: shapeBounds
      };
    });

    const origWidth = Math.max(1, origin.maxX - origin.minX);
    const origHeight = Math.max(1, origin.maxY - origin.minY);
    const targetWidth = targetBox.maxX - targetBox.minX;
    const targetHeight = targetBox.maxY - targetBox.minY;
    const scaleX = targetWidth / origWidth;
    const scaleY = targetHeight / origHeight;

    this.selectedImages = this.initialImages.map((img) => {
      const relX = img.x - origin.minX;
      const relY = img.y - origin.minY;
      const newX = targetBox.minX + relX * scaleX;
      const newY = targetBox.minY + relY * scaleY;
      const newW = Math.max(20, img.width * scaleX);
      const newH = Math.max(20, img.height * scaleY);
      let nextRotation = img.rotation || 0;
      if (rotationDelta !== 0) {
        const deg = Math.round(rotationDelta * (180 / Math.PI));
        nextRotation = ((img.rotation || 0) + deg) % 360;
        if (nextRotation < 0) nextRotation += 360;
      }
      return {
        ...img,
        x: newX,
        y: newY,
        width: newW,
        height: newH,
        rotation: nextRotation,
        bounds: {
          minX: newX,
          minY: newY,
          maxX: newX + newW,
          maxY: newY + newH
        }
      };
    });

    this.selectedTexts = this.initialTexts.map((t) => {
      const relX = t.x - origin.minX;
      const relY = t.y - origin.minY;
      const newX = targetBox.minX + relX * scaleX;
      const newY = targetBox.minY + relY * scaleY;
      const newW = Math.max(40, t.width * scaleX);
      const newH = Math.max(20, t.height * scaleY);
      return {
        ...t,
        x: newX,
        y: newY,
        width: newW,
        height: newH,
        bounds: {
          minX: newX,
          minY: newY,
          maxX: newX + newW,
          maxY: newY + newH
        }
      };
    });
  }

  private calculateResizedBox(
    box: StrokeBoundingBox,
    handle: SelectionHandle,
    dx: number,
    dy: number,
    pageWidth: number = 595,
    pageHeight: number = 842
  ): StrokeBoundingBox {
    let { minX, minY, maxX, maxY } = box;

    switch (handle) {
      case "nw":
        minX += dx;
        minY += dy;
        break;
      case "n":
        minY += dy;
        break;
      case "ne":
        maxX += dx;
        minY += dy;
        break;
      case "e":
        maxX += dx;
        break;
      case "se":
        maxX += dx;
        maxY += dy;
        break;
      case "s":
        maxY += dy;
        break;
      case "sw":
        minX += dx;
        maxY += dy;
        break;
      case "w":
        minX += dx;
        break;
    }

    if (minX > maxX - 10) minX = maxX - 10;
    if (minY > maxY - 10) minY = maxY - 10;

    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(pageWidth, maxX);
    maxY = Math.min(pageHeight, maxY);

    return { minX, minY, maxX, maxY };
  }

  private calculatePathDistance(points: { x: number; y: number }[]): number {
    let dist = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const dx = points[i + 1].x - points[i].x;
      const dy = points[i + 1].y - points[i].y;
      dist += Math.sqrt(dx * dx + dy * dy);
    }
    return dist;
  }

  private renderLassoPath(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement
  ): void {
    ctx.save();
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    const scale = canvas.width / (Number(canvas.dataset?.pageWidth) || canvas.clientWidth || canvas.width);
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }

    if (this.lassoPoints.length < 2) {
      return;
    }

    ctx.save();
    ctx.strokeStyle = "#3b82f6";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(this.lassoPoints[0].x, this.lassoPoints[0].y);

    for (let i = 1; i < this.lassoPoints.length; i++) {
      ctx.lineTo(this.lassoPoints[i].x, this.lassoPoints[i].y);
    }

    ctx.stroke();
    ctx.restore();
  }

  commitMove(
    targetPage: PageData,
    targetBox: StrokeBoundingBox,
    targetCanvas: HTMLCanvasElement
  ): void {
    if (!this.activePageId || !this.initialBounds) {
      return;
    }

    const sourcePageId = this.activePageId;
    const isCrossPage = targetPage.id !== sourcePageId;

    this.applyPreviewTransform(targetBox, 0);

    this.combinedBounds = SelectionEngine.computeCombinedBoundingBox(
      this.selectedStrokes,
      this.selectedShapes,
      this.selectedTexts,
      this.selectedImages
    );

    if (isCrossPage && this.callbacks.onElementsMovedAcrossPages) {
      this.activePageId = targetPage.id;

      this.callbacks.onElementsMovedAcrossPages(
        sourcePageId,
        targetPage.id,
        this.initialStrokes,
        this.selectedStrokes,
        this.initialShapes,
        this.selectedShapes,
        this.initialImages,
        this.selectedImages,
        this.initialTexts,
        this.selectedTexts
      );
      this.callbacks.onRequestRedraw(sourcePageId);
    } else {
      this.callbacks.onTransformCommitted(
        this.activePageId,
        this.initialStrokes,
        this.selectedStrokes,
        this.initialShapes,
        this.selectedShapes,
        this.initialImages,
        this.selectedImages,
        this.initialTexts,
        this.selectedTexts
      );
      this.callbacks.onRequestRedraw(this.activePageId);
    }

    const targetCtx = targetCanvas.getContext("2d");
    if (targetCtx && this.combinedBounds) {
      targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
      this.renderSelectionOverlay(targetCtx, targetCanvas, this.combinedBounds);
    }

    this.mode = "idle";
    this.initialBounds = null;
    this.initialStrokes = [];
    this.initialShapes = [];
    this.initialTexts = [];
    this.initialImages = [];
  }

  cancelMove(): void {
    this.flushPreview();
    if (this.mode === "moving") {
      this.mode = "idle";
      this.activeHandle = null;
      this.dragStartPoint = null;
      this.initialBounds = null;
      this.initialStrokes = [];
      this.initialShapes = [];
      this.initialTexts = [];
      this.initialImages = [];
      this.currentPreviewCanvas = null;
    }
  }

  renderSelectionDashedBox(
    ctx: CanvasRenderingContext2D,
    bounds: StrokeBoundingBox
  ): void {
    const locked = this.isSelectionLocked();
    ctx.save();
    ctx.strokeStyle = locked ? "#d97706" : "#2563eb";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);

    const pad = 4;
    const x = bounds.minX - pad;
    const y = bounds.minY - pad;
    const w = bounds.maxX - bounds.minX + pad * 2;
    const h = bounds.maxY - bounds.minY + pad * 2;

    ctx.strokeRect(x, y, w, h);

    if (locked) {
      ctx.setLineDash([]);
      const badgeSize = 16;
      const bx = x + w - badgeSize;
      const by = y - badgeSize / 2;
      ctx.fillStyle = "#d97706";
      ctx.fillRect(bx, by, badgeSize, badgeSize);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx + 4, by + 7, 8, 6);
      ctx.beginPath();
      ctx.arc(bx + 8, by + 7, 3, Math.PI, 0);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const handles = SelectionEngine.getHandlePositions(bounds);
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.moveTo(handles.n.x, handles.n.y);
    ctx.lineTo(handles.rotate.x, handles.rotate.y);
    ctx.stroke();

    ctx.fillStyle = "#2563eb";
    ctx.beginPath();
    ctx.arc(handles.rotate.x, handles.rotate.y, 5, 0, Math.PI * 2);
    ctx.fill();

    const handleKeys: (keyof typeof handles)[] = [
      "nw",
      "n",
      "ne",
      "e",
      "se",
      "s",
      "sw",
      "w"
    ];
    for (const key of handleKeys) {
      const pos = handles[key];
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 2;
      ctx.fillRect(pos.x - 4, pos.y - 4, 8, 8);
      ctx.strokeRect(pos.x - 4, pos.y - 4, 8, 8);
    }

    ctx.restore();
  }

  renderSelectionOverlay(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    bounds: StrokeBoundingBox
  ): void {
    ctx.save();
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    const scale = canvas.width / (Number(canvas.dataset?.pageWidth) || canvas.clientWidth || canvas.width);
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }

    for (const stroke of this.selectedStrokes) {
      StrokeGeometry.renderStroke(ctx, stroke);
    }
    for (const shape of this.selectedShapes) {
      ShapeRecognizer.renderShape(ctx, shape);
    }

    this.renderSelectionDashedBox(ctx, bounds);
  }

  destroy(): void {
    if (this.previewRafId !== null) {
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(this.previewRafId);
      }
      this.previewRafId = null;
    }
    this.pendingPreviewAction = null;
    this.clearSelection();
  }
}
