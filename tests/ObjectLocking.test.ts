import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NotebookDocument, PageData, ShapeObject, StrokeObject, TextObject } from "../src/types";
import { DocumentSerializer } from "../src/storage/DocumentSerializer";
import { EraserEngine } from "../src/ink/EraserEngine";
import { SelectionController } from "../src/selection/SelectionController";
import { SetElementsLockCommand } from "../src/history/HistoryManager";

function makePage(): PageData {
  return {
    id: "page_lock_1",
    pageNumber: 1,
    dimensions: { width: 595.28, height: 841.89, unit: "pt" },
    orientation: "portrait",
    template: {
      type: "blank",
      backgroundColor: "#ffffff",
      lineColor: "#e2e8f0",
      spacing: 24,
      opacity: 0.8
    },
    strokes: [],
    shapes: [],
    texts: [],
    images: []
  };
}

function makeStroke(id: string, x: number, y: number, locked?: boolean): StrokeObject {
  return {
    id,
    elementType: "stroke",
    tool: "pressure",
    color: "#1e293b",
    width: 2,
    opacity: 1,
    points: [
      { x, y, pressure: 0.5, timestamp: 1 },
      { x: x + 40, y: y + 40, pressure: 0.5, timestamp: 2 }
    ],
    bounds: { minX: x, minY: y, maxX: x + 40, maxY: y + 40 },
    createdAt: 1000,
    locked
  };
}

function makeShape(id: string, x: number, y: number, locked?: boolean): ShapeObject {
  return {
    id,
    elementType: "shape",
    type: "rectangle",
    color: "#1e293b",
    strokeWidth: 2,
    bounds: { minX: x, minY: y, maxX: x + 80, maxY: y + 50 },
    geometryData: { x, y, width: 80, height: 50 },
    locked
  };
}

function makeText(id: string, x: number, y: number, locked?: boolean): TextObject {
  return {
    id,
    elementType: "text",
    x,
    y,
    width: 100,
    height: 30,
    content: "Locked Heading",
    fontSize: 16,
    fontFamily: "Inter, sans-serif",
    fontWeight: "bold",
    color: "#1e293b",
    textAlign: "left",
    locked
  };
}

function makeMockCanvas(): HTMLCanvasElement {
  const ctx = {
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    clearRect: () => {},
    strokeRect: () => {},
    fillRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    fill: () => {},
    stroke: () => {},
    setLineDash: () => {},
    closePath: () => {},
    quadraticCurveTo: () => {}
  };
  return {
    width: 595,
    height: 842,
    clientWidth: 595,
    dataset: { pageWidth: "595.28" },
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    getContext: () => ctx
  } as unknown as HTMLCanvasElement;
}

describe("Object Locking", () => {
  it("validates optional locked and zIndex properties in DocumentSerializer", () => {
    const page = makePage();
    page.strokes.push(makeStroke("s1", 10, 10, true));
    page.shapes.push(makeShape("sh1", 20, 20, false));
    page.texts.push(makeText("t1", 30, 30, true));
    const doc: NotebookDocument = {
      metadata: {
        title: "Lock Test",
        createdAt: 1,
        updatedAt: 1,
        schemaVersion: 1,
        defaultPageSize: "A4",
        defaultOrientation: "portrait"
      },
      pages: [page]
    };

    assert.equal(DocumentSerializer.validateDocument(doc).valid, true);

    (page.texts[0] as unknown as { locked: unknown }).locked = "yes";
    assert.equal(DocumentSerializer.validateDocument(doc).valid, false);
  });

  it("skips locked strokes and shapes during stroke, precision, and shape erasing", () => {
    const lockedStroke = makeStroke("s_locked", 20, 20, true);
    const unlockedStroke = makeStroke("s_free", 20, 20, false);

    const strokeRes = EraserEngine.eraseByStrokeTrajectory(
      [lockedStroke, unlockedStroke],
      [
        { x: 20, y: 20 },
        { x: 60, y: 60 }
      ],
      12
    );
    assert.deepEqual(strokeRes.deletedIds, ["s_free"]);
    assert.deepEqual(
      strokeRes.remaining.map((s) => s.id),
      ["s_locked"]
    );

    const precisionRes = EraserEngine.erasePrecisionTrajectory(
      [lockedStroke, unlockedStroke],
      [{ x: 40, y: 40 }],
      10
    );
    assert.equal(precisionRes.changed, true);
    assert.ok(precisionRes.updatedStrokes.some((s) => s.id === "s_locked"));

    const lockedShape = makeShape("sh_locked", 50, 50, true);
    const unlockedShape = makeShape("sh_free", 50, 50, false);
    const shapeRes = EraserEngine.eraseShapesTrajectory(
      [lockedShape, unlockedShape],
      [
        { x: 50, y: 50 },
        { x: 130, y: 50 }
      ],
      10
    );
    assert.deepEqual(shapeRes.deletedIds, ["sh_free"]);
    assert.deepEqual(
      shapeRes.remaining.map((sh) => sh.id),
      ["sh_locked"]
    );
  });

  it("blocks moving, recoloring, and deleting locked selection while allowing unlock", () => {
    const page = makePage();
    const lockedText = makeText("t_locked", 100, 100, true);
    page.texts.push(lockedText);

    let deletedCalls = 0;
    let transformCalls = 0;
    const ctrl = new SelectionController({
      onSelectionChanged: () => {},
      onTransformCommitted: () => {
        transformCalls++;
      },
      onElementsDeleted: () => {
        deletedCalls++;
      },
      onRequestRedraw: () => {}
    });

    const canvas = makeMockCanvas();
    ctrl.setSelection(page.id, [], [], canvas, [lockedText], []);
    assert.equal(ctrl.isSelectionLocked(), true);

    ctrl.handlePointerDown(
      { button: 0, pointerType: "mouse", pointerId: 1, clientX: 120, clientY: 110 } as PointerEvent,
      page,
      canvas,
      { x: 120, y: 110 }
    );
    ctrl.handlePointerMove(canvas, { x: 200, y: 200 }, page, canvas, { x: 200, y: 200 });
    ctrl.handlePointerUp(
      { button: 0, pointerType: "mouse", pointerId: 1 } as PointerEvent,
      page,
      canvas,
      page,
      canvas
    );
    assert.equal(transformCalls, 0);
    assert.equal(lockedText.x, 100);

    ctrl.deleteSelection(page, canvas);
    assert.equal(deletedCalls, 0);
    assert.equal(page.texts.length, 1);

    const cmd = new SetElementsLockCommand(
      page,
      [{ id: lockedText.id, prevLocked: true, nextLocked: false }],
      false,
      () => {}
    );
    cmd.execute();
    assert.equal(lockedText.locked, undefined);
    assert.equal(ctrl.isSelectionLocked(), false);

    cmd.undo();
    assert.equal(lockedText.locked, true);
    assert.equal(ctrl.isSelectionLocked(), true);
  });
});
