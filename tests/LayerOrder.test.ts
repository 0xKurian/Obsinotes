import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PageData, ShapeObject, StrokeObject, TextObject, ImageObject } from "../src/types";
import {
  computeLayerReorder,
  computePageCssZIndexMap,
  getNextPageZIndex,
  getSortedPageElements,
  partitionCanvasAndDomRuns
} from "../src/model/LayerOrder";
import { ReorderElementsCommand } from "../src/history/HistoryManager";
import { SelectionEngine } from "../src/selection/SelectionEngine";
import { exportPageToSvg } from "../src/export/SvgExporter";

function makeBasePage(): PageData {
  return {
    id: "page_1",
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

function makeStroke(id: string, zIndex?: number): StrokeObject {
  return {
    id,
    elementType: "stroke",
    tool: "pressure",
    color: "#1e293b",
    width: 2,
    opacity: 1,
    points: [
      { x: 10, y: 10, pressure: 0.5, timestamp: 1 },
      { x: 50, y: 50, pressure: 0.5, timestamp: 2 }
    ],
    bounds: { minX: 10, minY: 10, maxX: 50, maxY: 50 },
    createdAt: 1000,
    zIndex
  };
}

function makeShape(id: string, x: number, y: number, w: number, h: number, fillColor?: string, zIndex?: number): ShapeObject {
  return {
    id,
    elementType: "shape",
    type: "rectangle",
    color: "#1e293b",
    strokeWidth: 2,
    fillColor,
    bounds: { minX: x, minY: y, maxX: x + w, maxY: y + h },
    geometryData: { x, y, width: w, height: h },
    zIndex
  };
}

function makeText(id: string, x: number, y: number, w: number, h: number, content: string, zIndex?: number): TextObject {
  return {
    id,
    elementType: "text",
    x,
    y,
    width: w,
    height: h,
    content,
    fontSize: 16,
    fontFamily: "Inter, sans-serif",
    fontWeight: "normal",
    color: "#1e293b",
    textAlign: "left",
    zIndex
  };
}

function makeImage(id: string, x: number, y: number, zIndex?: number): ImageObject {
  return {
    id,
    elementType: "image",
    assetId: "img.png",
    vaultPath: "attachments/img.png",
    x,
    y,
    width: 100,
    height: 80,
    rotation: 0,
    zIndex
  };
}

describe("LayerOrder & Z-Index Stacking", () => {
  it("falls back to deterministic legacy order when zIndex is absent", () => {
    const page = makeBasePage();
    page.texts.push(makeText("t1", 10, 10, 100, 40, "Answer"));
    page.images.push(makeImage("i1", 10, 10));
    page.strokes.push(makeStroke("s1"));
    page.shapes.push(makeShape("sh1", 10, 10, 100, 40, "#ff0000"));

    const sorted = getSortedPageElements(page);
    assert.deepEqual(
      sorted.map((e) => e.item.id),
      ["sh1", "s1", "i1", "t1"]
    );
  });

  it("computes next zIndex above all existing elements", () => {
    const page = makeBasePage();
    assert.equal(getNextPageZIndex(page), 1);

    page.texts.push(makeText("t1", 10, 10, 100, 40, "Answer", 3));
    page.shapes.push(makeShape("sh1", 10, 10, 100, 40, "#1e293b", 7));
    assert.equal(getNextPageZIndex(page), 8);
  });

  it("supports bringToFront, sendToBack, bringForward, and sendBackward with undo/redo", () => {
    const page = makeBasePage();
    page.texts.push(makeText("t1", 10, 10, 100, 40, "Answer", 1));
    page.shapes.push(makeShape("sh1", 10, 10, 100, 40, "#1e293b", 2));
    page.strokes.push(makeStroke("s1", 3));

    const sendBackEntries = computeLayerReorder(page, new Set(["s1"]), "sendToBack");
    let mutated = 0;
    const cmd = new ReorderElementsCommand(page, sendBackEntries, () => {
      mutated++;
    });
    cmd.execute();
    assert.equal(mutated, 1);
    assert.deepEqual(
      getSortedPageElements(page).map((e) => e.item.id),
      ["s1", "t1", "sh1"]
    );

    const forwardEntries = computeLayerReorder(page, new Set(["s1"]), "bringForward");
    new ReorderElementsCommand(page, forwardEntries, () => {}).execute();
    assert.deepEqual(
      getSortedPageElements(page).map((e) => e.item.id),
      ["t1", "s1", "sh1"]
    );

    const backwardEntries = computeLayerReorder(page, new Set(["sh1"]), "sendBackward");
    new ReorderElementsCommand(page, backwardEntries, () => {}).execute();
    assert.deepEqual(
      getSortedPageElements(page).map((e) => e.item.id),
      ["t1", "sh1", "s1"]
    );

    const frontEntries = computeLayerReorder(page, new Set(["t1"]), "bringToFront");
    const frontCmd = new ReorderElementsCommand(page, frontEntries, () => {});
    frontCmd.execute();
    assert.deepEqual(
      getSortedPageElements(page).map((e) => e.item.id),
      ["sh1", "s1", "t1"]
    );

    frontCmd.undo();
    assert.deepEqual(
      getSortedPageElements(page).map((e) => e.item.id),
      ["t1", "sh1", "s1"]
    );

    cmd.undo();
    assert.equal(page.strokes[0].zIndex, 3);
  });

  it("partitions contiguous canvas runs and interleaved DOM layers cleanly", () => {
    const page = makeBasePage();
    page.strokes.push(makeStroke("s1", 1));
    page.texts.push(makeText("t1", 10, 10, 100, 40, "Hidden answer", 2));
    page.shapes.push(makeShape("sh1", 10, 10, 100, 40, "#1e293b", 3));
    page.images.push(makeImage("i1", 20, 20, 4));

    const { canvasRuns, domCssZIndexMap } = partitionCanvasAndDomRuns(page);
    assert.equal(canvasRuns.length, 2);
    assert.deepEqual(
      canvasRuns[0].strokes.map((s) => s.id),
      ["s1"]
    );
    assert.deepEqual(
      canvasRuns[1].shapes.map((sh) => sh.id),
      ["sh1"]
    );
    assert.ok(canvasRuns[0].zIndex < (domCssZIndexMap.get("t1") ?? 0));
    assert.ok((domCssZIndexMap.get("t1") ?? 0) < canvasRuns[1].zIndex);
    assert.ok(canvasRuns[1].zIndex < (domCssZIndexMap.get("i1") ?? 0));

    const cssMap = computePageCssZIndexMap(page);
    assert.equal(cssMap.get("s1"), 10);
    assert.equal(cssMap.get("t1"), 11);
    assert.equal(cssMap.get("sh1"), 12);
    assert.equal(cssMap.get("i1"), 13);
  });

  it("hits solid filled shape covering text on top, while allowing click-through inside unfilled frame", () => {
    const text = makeText("t1", 100, 100, 120, 40, "Answer", 1);
    const solidShape = makeShape("sh_solid", 90, 90, 140, 60, "#2563eb", 2);
    const hitSolid = SelectionEngine.hitTestSingleElement([], [solidShape], 150, 120, 8, [text], []);
    assert.equal(hitSolid?.shape?.id, "sh_solid");

    const hollowShape = makeShape("sh_hollow", 90, 90, 140, 60, undefined, 2);
    const hitThroughHollow = SelectionEngine.hitTestSingleElement([], [hollowShape], 150, 120, 8, [text], []);
    assert.equal(hitThroughHollow?.text?.id, "t1");
  });

  it("exports SVG elements in unified zIndex order when explicit zIndex is present", () => {
    const page = makeBasePage();
    page.texts.push(makeText("t1", 10, 10, 100, 40, "Hidden", 1));
    page.shapes.push(makeShape("sh1", 10, 10, 100, 40, "#000000", 2));

    const svg = exportPageToSvg(page, { includeTemplate: false });
    const textIdx = svg.indexOf("Hidden");
    const rectIdx = svg.indexOf("<rect");
    assert.ok(textIdx !== -1 && rectIdx !== -1);
    assert.ok(textIdx < rectIdx, "Text at zIndex 1 should appear before covering shape at zIndex 2");
  });
});
