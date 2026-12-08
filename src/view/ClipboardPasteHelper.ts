import { ImageObject, PageData, TextObject } from "../types";
import { getNextPageZIndex } from "../model/LayerOrder";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp"]);

export function isImageExtension(ext: string): boolean {
  return IMAGE_EXTENSIONS.has((ext || "").toLowerCase());
}

export function extractWikilinkTarget(rawText: string): string | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(/^!?\[\[(.*?)\]\]$/);
  if (!match) {
    return null;
  }
  const inner = match[1].split("|")[0]?.split("#")[0]?.trim() || "";
  return inner.length > 0 ? inner : null;
}

export function clampPastePosition(
  targetX: number,
  targetY: number,
  width: number,
  height: number,
  page: PageData,
  margin: number = 16
): { x: number; y: number } {
  const maxX = Math.max(margin, page.dimensions.width - margin - width);
  const maxY = Math.max(margin, page.dimensions.height - margin - height);
  return {
    x: Math.max(margin, Math.min(Math.round(targetX), maxX)),
    y: Math.max(margin, Math.min(Math.round(targetY), maxY))
  };
}

export function createPastedTextObject(
  page: PageData,
  rawText: string,
  targetX: number,
  targetY: number,
  options: {
    fontSize: number;
    fontFamily: string;
    fontWeight: string;
    italic?: boolean;
    underline?: boolean;
    textAlign: "left" | "center" | "right";
    color: string;
  }
): TextObject {
  const margin = 16;
  const content = rawText.replace(/\r\n/g, "\n").trimEnd();
  const lines = content.split("\n");
  const maxLineLen = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const estWidth = Math.max(120, Math.min(380, Math.round(maxLineLen * (options.fontSize * 0.58) + 24)));
  const maxAllowedW = Math.max(80, page.dimensions.width - margin * 2);
  const width = Math.min(estWidth, maxAllowedW);
  const wrappedLines = lines.reduce((sum, line) => {
    const charsPerLine = Math.max(12, Math.floor((width - 16) / Math.max(6, options.fontSize * 0.55)));
    return sum + Math.max(1, Math.ceil(line.length / charsPerLine));
  }, 0);
  const lineHeight = Math.round(options.fontSize * 1.4);
  const maxAllowedH = Math.max(36, page.dimensions.height - margin * 2);
  const height = Math.min(maxAllowedH, Math.max(36, wrappedLines * lineHeight + 12));

  const pos = clampPastePosition(targetX, targetY, width, height, page, margin);

  return {
    id: `text_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    elementType: "text",
    x: pos.x,
    y: pos.y,
    width,
    height,
    content,
    fontSize: options.fontSize,
    fontFamily: options.fontFamily,
    fontWeight: options.fontWeight,
    color: options.color,
    textAlign: options.textAlign,
    italic: Boolean(options.italic),
    underline: Boolean(options.underline),
    zIndex: getNextPageZIndex(page),
    bounds: {
      minX: pos.x,
      minY: pos.y,
      maxX: pos.x + width,
      maxY: pos.y + height
    }
  };
}

export function createPastedImageObject(
  page: PageData,
  vaultPath: string,
  width: number,
  height: number,
  targetX: number,
  targetY: number
): ImageObject {
  const pos = clampPastePosition(targetX - width / 2, targetY - height / 2, width, height, page, 16);
  return {
    id: `img_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    elementType: "image",
    assetId: vaultPath,
    vaultPath,
    x: pos.x,
    y: pos.y,
    width,
    height,
    rotation: 0,
    opacity: 1,
    zIndex: getNextPageZIndex(page),
    bounds: {
      minX: pos.x,
      minY: pos.y,
      maxX: pos.x + width,
      maxY: pos.y + height
    }
  };
}
