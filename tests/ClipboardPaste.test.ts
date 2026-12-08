import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PageData } from "../src/types";
import {
  clampPastePosition,
  createPastedImageObject,
  createPastedTextObject,
  extractWikilinkTarget,
  isImageExtension
} from "../src/view/ClipboardPasteHelper";

function makePage(): PageData {
  return {
    id: "page_paste_1",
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

describe("ClipboardPasteHelper", () => {
  it("extracts wikilink targets and identifies image extensions", () => {
    assert.equal(extractWikilinkTarget("![[attachments/diagram.png]]"), "attachments/diagram.png");
    assert.equal(extractWikilinkTarget("[[lecture.pdf#page=2|Lecture]]"), "lecture.pdf");
    assert.equal(extractWikilinkTarget("Just plain lesson text"), null);
    assert.equal(isImageExtension("png"), true);
    assert.equal(isImageExtension("WEBP"), true);
    assert.equal(isImageExtension("pdf"), false);
  });

  it("clamps paste coordinates inside page margins", () => {
    const page = makePage();
    const pos = clampPastePosition(580, 820, 200, 100, page, 16);
    assert.ok(pos.x + 200 <= page.dimensions.width - 16 + 0.01);
    assert.ok(pos.y + 100 <= page.dimensions.height - 16 + 0.01);

    const posMin = clampPastePosition(-50, -20, 120, 60, page, 16);
    assert.equal(posMin.x, 16);
    assert.equal(posMin.y, 16);
  });

  it("creates pasted TextObject with active font settings and next zIndex", () => {
    const page = makePage();
    page.shapes.push({
      id: "sh_existing",
      elementType: "shape",
      type: "rectangle",
      color: "#000000",
      strokeWidth: 2,
      bounds: { minX: 10, minY: 10, maxX: 50, maxY: 50 },
      geometryData: { x: 10, y: 10, width: 40, height: 40 },
      zIndex: 5
    });

    const textObj = createPastedTextObject(page, "Line 1\nLine 2", 120, 200, {
      fontSize: 18,
      fontFamily: '"Comic Sans MS", sans-serif',
      fontWeight: "bold",
      italic: true,
      underline: false,
      textAlign: "left",
      color: "#2563eb"
    });

    assert.equal(textObj.content, "Line 1\nLine 2");
    assert.equal(textObj.fontFamily, '"Comic Sans MS", sans-serif');
    assert.equal(textObj.fontSize, 18);
    assert.equal(textObj.fontWeight, "bold");
    assert.equal(textObj.italic, true);
    assert.equal(textObj.zIndex, 6);
    assert.equal(textObj.x, 120);
    assert.equal(textObj.y, 200);
    assert.ok(textObj.bounds);
    assert.equal(textObj.bounds.minX, textObj.x);
    assert.equal(textObj.bounds.maxY, textObj.y + textObj.height);
  });

  it("creates pasted ImageObject centered at target coordinates and clamped to page", () => {
    const page = makePage();
    const imgObj = createPastedImageObject(page, "attachments/shot.png", 200, 100, 300, 400);
    assert.equal(imgObj.vaultPath, "attachments/shot.png");
    assert.equal(imgObj.x, 200);
    assert.equal(imgObj.y, 350);
    assert.equal(imgObj.zIndex, 1);
  });
});
