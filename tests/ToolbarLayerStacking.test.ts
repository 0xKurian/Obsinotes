import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { GestureInputDelegate, GestureInputRouter } from "../src/view/GestureInputRouter";
import { InkingController } from "../src/ink/InkingController";
import { PageData } from "../src/types";

function getCssRuleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`);
  const match = css.match(regex);
  assert.ok(match, `Expected CSS rule for ${selector}`);
  return match[1];
}

function getNumericZIndex(ruleBody: string, selector: string): number {
  const match = ruleBody.match(/z-index\s*:\s*(\d+)/);
  assert.ok(match, `Expected numeric z-index in ${selector}`);
  return Number(match[1]);
}

type EventMap = Map<string, Array<(ev: unknown) => void>>;

function createMockElement() {
  const classes = new Set<string>();
  const listeners: EventMap = new Map();
  const styles: Record<string, string> = {};

  return {
    classes,
    listeners,
    styles,
    scrollLeft: 0,
    scrollTop: 0,
    width: 595,
    height: 842,
    dataset: { pageWidth: "595", pageHeight: "842" },
    addClass: (c: string) => classes.add(c),
    removeClass: (c: string) => classes.delete(c),
    toggleClass: (c: string, force?: boolean) => {
      const shouldAdd = force !== undefined ? force : !classes.has(c);
      if (shouldAdd) classes.add(c);
      else classes.delete(c);
    },
    hasClass: (c: string) => classes.has(c),
    setCssStyles: (s: Record<string, string>) => Object.assign(styles, s),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    getContext: () => ({
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      setTransform: () => {}
    })
  };
}

function createRouterHarness(options?: {
  isPointOverFloatingUi?: (clientX: number, clientY: number, target?: EventTarget | null) => boolean;
  isTextEditing?: () => boolean;
}) {
  const rootEl = createMockElement();
  const scrollerEl = createMockElement();
  const pagesContainerEl = createMockElement();
  const pageFrameEl = createMockElement();
  const activeCanvasEl = createMockElement();
  const committedCanvasEl = createMockElement();
  const eraserCursorEl = createMockElement();
  const penCursorEl = createMockElement();
  eraserCursorEl.addClass("is-hidden");
  penCursorEl.addClass("is-hidden");

  const windowListeners: EventMap = new Map();
  const drawingActiveCalls: boolean[] = [];
  const toolTransitions: string[] = [];

  const page: PageData = {
    id: "page_1",
    pageNumber: 1,
    orientation: "portrait",
    template: {
      type: "grid",
      backgroundColor: "#ffffff",
      lineColor: "#cbd5e1",
      spacing: 24,
      opacity: 0.8
    },
    dimensions: { width: 595, height: 842, unit: "pt" },
    strokes: [],
    shapes: [],
    texts: [],
    images: []
  };

  const inking = new InkingController({
    getZoomLevel: () => 1,
    onStrokeCommitted: () => {},
    onStrokesErased: () => {}
  });
  inking.setTool("eraser");
  inking.setEraserRadius(12);

  const registerOnMap = (map: EventMap, type: string, cb: (ev: unknown) => void) => {
    const existing = map.get(type) ?? [];
    existing.push(cb);
    map.set(type, existing);
  };

  const delegate: GestureInputDelegate = {
    app: {} as GestureInputDelegate["app"],
    getRootContainerEl: () => rootEl as unknown as HTMLElement,
    getScrollerEl: () => scrollerEl as unknown as HTMLElement,
    getPagesContainerEl: () => pagesContainerEl as unknown as HTMLElement,
    getEraserCursorEl: () => eraserCursorEl as unknown as HTMLElement,
    getPenCursorEl: () => penCursorEl as unknown as HTMLElement,
    shouldShowPenCursor: () => true,
    isPointOverFloatingUi: options?.isPointOverFloatingUi,
    getFilePath: () => "test.gnote.md",
    getCurrentPageNumber: () => 1,
    getPageByNumber: () => page,
    getAllPages: () => [page],
    getInkingController: () => inking,
    getSelectionController: () =>
      ({
        hasSelection: () => false,
        handlePointerDown: () => {},
        handlePointerMove: () => {},
        handlePointerUp: () => {},
        clearSelection: () => {}
      }) as unknown as ReturnType<GestureInputDelegate["getSelectionController"]>,
    getTextController: () =>
      ({
        isEditing: () => options?.isTextEditing?.() ?? false,
        commitActiveEdit: () => {}
      }) as unknown as ReturnType<GestureInputDelegate["getTextController"]>,
    getImageController: () =>
      ({
        getSelectedImageId: () => null
      }) as unknown as ReturnType<GestureInputDelegate["getImageController"]>,
    getHistoryManager: () =>
      ({ execute: () => {} }) as unknown as ReturnType<GestureInputDelegate["getHistoryManager"]>,
    getCanvasHost: () =>
      ({ ensurePageCanvasesMounted: () => {} }) as unknown as ReturnType<GestureInputDelegate["getCanvasHost"]>,
    getZoomController: () =>
      ({
        getZoomLevel: () => 1,
        flushCanvasResolutionUpdate: () => {},
        scheduleCanvasResolutionUpdate: () => {}
      }) as unknown as ReturnType<GestureInputDelegate["getZoomController"]>,
    getDragCoordinator: () =>
      ({
        isDraggingSelection: () => false,
        setDragStartClient: () => {},
        updateSelectionDrag: () => {},
        finishSelectionDrag: () => {},
        cancelSelectionDrag: () => {}
      }) as unknown as ReturnType<GestureInputDelegate["getDragCoordinator"]>,
    getSelectionSubMode: () => "lasso",
    getCurrentShapeType: () => "rectangle",
    isShapeFillEnabled: () => false,
    getShapeFillColor: () => "#ffffff",
    getCurrentStickyColor: () => "#fef08a",
    getCurrentTextOptions: () => ({
      fontSize: 16,
      fontWeight: "normal",
      italic: false,
      underline: false,
      textAlign: "left",
      color: "#1e293b"
    }),
    getDrawWithFinger: () => false,
    getTwoFingerTapUndoRedo: () => true,
    getStylusButtonAction: () => "hold",
    isDarkColor: () => false,
    resolveResourcePath: (p) => p,
    blurFocusedToolbarControl: () => {},
    setToolbarDrawingActive: (active) => {
      drawingActiveCalls.push(active);
    },
    setToolbarActiveTool: (tool) => {
      toolTransitions.push(tool);
    },
    setActiveTool: (tool) => {
      inking.setTool(tool);
      toolTransitions.push(tool);
    },
    onUndo: () => {},
    onRedo: () => {},
    handleMutation: () => {},
    insertTextBox: () => {},
    insertStickyNote: () => {},
    openImagePicker: () => {},
    openPdfPicker: () => {},
    addNewPage: () => {},
    duplicateCurrentPage: () => {},
    openQuickRenameModal: () => {},
    openExportModal: () => {},
    promptAndImportLocalPdf: async () => {},
    promptAndImportVaultPdf: async () => {},
    registerDomEvent: (el, type, cb) => {
      const mockEl = el as unknown as ReturnType<typeof createMockElement>;
      registerOnMap(mockEl.listeners, type, cb as (ev: unknown) => void);
    },
    registerWindowDomEvent: (type, cb) => {
      registerOnMap(windowListeners, type, cb as (ev: unknown) => void);
    }
  };

  const router = new GestureInputRouter(delegate);
  router.bindScrollerAndGlobalEvents(
    scrollerEl as unknown as HTMLElement,
    pagesContainerEl as unknown as HTMLElement,
    rootEl as unknown as HTMLElement
  );
  router.bindPageInteractionEvents(
    page,
    pageFrameEl as unknown as HTMLElement,
    activeCanvasEl as unknown as HTMLCanvasElement,
    committedCanvasEl as unknown as HTMLCanvasElement
  );

  const emitWindow = (type: string, props: Record<string, unknown>) => {
    const ev = {
      preventDefault: () => {},
      stopPropagation: () => {},
      ...props
    };
    for (const cb of windowListeners.get(type) ?? []) {
      cb(ev);
    }
  };

  const emitCanvas = (type: string, props: Record<string, unknown>) => {
    const ev = {
      preventDefault: () => {},
      stopPropagation: () => {},
      ...props
    };
    for (const cb of activeCanvasEl.listeners.get(type) ?? []) {
      cb(ev);
    }
  };

  return {
    router,
    inking,
    eraserCursorEl,
    penCursorEl,
    drawingActiveCalls,
    toolTransitions,
    emitWindow,
    emitCanvas
  };
}

describe("Toolbar Layer Stacking & Floating UI Cursor Guards", () => {
  test("isolates page-frame and scroller stacking contexts below floating UI overlays", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "styles.css"), "utf8");

    const pageFrameRule = getCssRuleBody(css, ".notepages-page-frame");
    assert.match(pageFrameRule, /isolation\s*:\s*isolate/);
    assert.equal(getNumericZIndex(pageFrameRule, ".notepages-page-frame"), 0);

    const scrollerRule = getCssRuleBody(css, ".notepages-scroller");
    assert.match(scrollerRule, /position\s*:\s*relative/);
    assert.match(scrollerRule, /isolation\s*:\s*isolate/);
    const scrollerZ = getNumericZIndex(scrollerRule, ".notepages-scroller");

    const minimapZ = getNumericZIndex(
      getCssRuleBody(css, ".notepages-minimap-container"),
      ".notepages-minimap-container"
    );
    const toolbarZ = getNumericZIndex(
      getCssRuleBody(css, ".notepages-toolbar-float-wrapper"),
      ".notepages-toolbar-float-wrapper"
    );
    const pagePopoverZ = getNumericZIndex(
      getCssRuleBody(css, ".notepages-page-popover"),
      ".notepages-page-popover"
    );
    const toolbarPopoverZ = getNumericZIndex(
      getCssRuleBody(css, ".notepages-page-popover.notepages-toolbar-popover"),
      ".notepages-page-popover.notepages-toolbar-popover"
    );

    assert.ok(scrollerZ < minimapZ, `scroller z-index (${scrollerZ}) must be below minimap (${minimapZ})`);
    assert.ok(scrollerZ < toolbarZ, `scroller z-index (${scrollerZ}) must be below toolbar (${toolbarZ})`);
    assert.ok(toolbarZ < pagePopoverZ, `toolbar z-index (${toolbarZ}) must be below page popover (${pagePopoverZ})`);
    assert.ok(
      pagePopoverZ < toolbarPopoverZ,
      `page popover z-index (${pagePopoverZ}) must be below toolbar popover (${toolbarPopoverZ})`
    );
  });

  test("hides eraser and pen hover cursors over floating UI even when toolbar was built after event binding", () => {
    const isOverDockPill = (x: number, y: number) => x >= 150 && x <= 650 && y >= 10 && y <= 54;
    const isOverSubDockPill = (x: number, y: number) => x >= 320 && x <= 480 && y >= 62 && y <= 98;
    const harness = createRouterHarness({
      isPointOverFloatingUi: (x, y) => isOverDockPill(x, y) || isOverSubDockPill(x, y)
    });

    harness.emitWindow("pointermove", { clientX: 250, clientY: 250, pointerType: "mouse", buttons: 0 });
    assert.equal(harness.eraserCursorEl.hasClass("is-hidden"), false);

    harness.emitWindow("pointermove", { clientX: 400, clientY: 30, pointerType: "mouse", buttons: 0 });
    assert.equal(harness.eraserCursorEl.hasClass("is-hidden"), true);

    harness.emitWindow("pointermove", { clientX: 200, clientY: 80, pointerType: "mouse", buttons: 0 });
    assert.equal(harness.eraserCursorEl.hasClass("is-hidden"), false);

    harness.inking.setTool("pressure");
    harness.emitWindow("pointermove", { clientX: 200, clientY: 80, pointerType: "mouse", buttons: 0 });
    assert.equal(harness.penCursorEl.hasClass("is-hidden"), false);

    harness.emitWindow("pointermove", { clientX: 400, clientY: 80, pointerType: "mouse", buttons: 0 });
    assert.equal(harness.penCursorEl.hasClass("is-hidden"), true);
  });

  test("skips stylus hover button transition while hovering floating UI controls", () => {
    const harness = createRouterHarness({
      isPointOverFloatingUi: (_x, y) => y <= 54
    });
    harness.inking.setTool("pressure");

    harness.router.handleStylusHoverButton({
      clientX: 300,
      clientY: 28,
      pointerType: "pen",
      buttons: 32,
      pressure: 0,
      pointerId: 1
    } as unknown as PointerEvent);

    assert.equal(harness.inking.activeTool, "pressure");
    assert.equal(harness.toolTransitions.length, 0);
  });

  test("clears toolbar drawing active state on early pointerdown return, blur, and resetState", () => {
    const harness = createRouterHarness({
      isTextEditing: () => true
    });
    harness.inking.setTool("eraser");

    harness.emitCanvas("pointerdown", {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      buttons: 1,
      clientX: 100,
      clientY: 120
    });
    assert.equal(harness.drawingActiveCalls.at(-1), false);

    harness.emitWindow("blur", {});
    assert.equal(harness.drawingActiveCalls.at(-1), false);

    harness.router.resetState();
    assert.equal(harness.drawingActiveCalls.at(-1), false);
  });
});
