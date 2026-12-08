import {
  ImageObject,
  LayerAction,
  PageData,
  ShapeObject,
  StrokeObject,
  TextObject
} from "../types";

export type OrderedPageElement =
  | { kind: "stroke"; item: StrokeObject; effectiveZ: number; arrayIndex: number }
  | { kind: "shape"; item: ShapeObject; effectiveZ: number; arrayIndex: number }
  | { kind: "text"; item: TextObject; effectiveZ: number; arrayIndex: number }
  | { kind: "image"; item: ImageObject; effectiveZ: number; arrayIndex: number };

export interface CanvasRenderRun {
  strokes: StrokeObject[];
  shapes: ShapeObject[];
  zIndex: number;
}

export interface LayerReorderEntry {
  id: string;
  prevZ: number | undefined;
  nextZ: number;
}

const LEGACY_KIND_RANK: Record<OrderedPageElement["kind"], number> = {
  shape: 0,
  stroke: 1,
  image: 2,
  text: 3
};

const BASE_ELEMENT_CSS_Z = 10;
const MAX_CANVAS_SLICES = 6;

export function getElementEffectiveZ(
  zIndex: number | undefined,
  kind: OrderedPageElement["kind"],
  arrayIndex: number
): number {
  if (typeof zIndex === "number" && Number.isFinite(zIndex)) {
    return zIndex;
  }
  return LEGACY_KIND_RANK[kind] * 0.1 + arrayIndex * 0.00001;
}

export function getSortedPageElements(page: PageData): OrderedPageElement[] {
  const elements: OrderedPageElement[] = [];

  if (Array.isArray(page.shapes)) {
    for (let i = 0; i < page.shapes.length; i++) {
      const item = page.shapes[i];
      elements.push({
        kind: "shape",
        item,
        effectiveZ: getElementEffectiveZ(item.zIndex, "shape", i),
        arrayIndex: i
      });
    }
  }

  if (Array.isArray(page.strokes)) {
    for (let i = 0; i < page.strokes.length; i++) {
      const item = page.strokes[i];
      elements.push({
        kind: "stroke",
        item,
        effectiveZ: getElementEffectiveZ(item.zIndex, "stroke", i),
        arrayIndex: i
      });
    }
  }

  if (Array.isArray(page.images)) {
    for (let i = 0; i < page.images.length; i++) {
      const item = page.images[i];
      elements.push({
        kind: "image",
        item,
        effectiveZ: getElementEffectiveZ(item.zIndex, "image", i),
        arrayIndex: i
      });
    }
  }

  if (Array.isArray(page.texts)) {
    for (let i = 0; i < page.texts.length; i++) {
      const item = page.texts[i];
      elements.push({
        kind: "text",
        item,
        effectiveZ: getElementEffectiveZ(item.zIndex, "text", i),
        arrayIndex: i
      });
    }
  }

  elements.sort((a, b) => {
    if (a.effectiveZ !== b.effectiveZ) {
      return a.effectiveZ - b.effectiveZ;
    }
    const rankDiff = LEGACY_KIND_RANK[a.kind] - LEGACY_KIND_RANK[b.kind];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.arrayIndex - b.arrayIndex;
  });

  return elements;
}

export function hasExplicitPageZIndex(page: PageData): boolean {
  const hasZ = (el: { zIndex?: number }): boolean =>
    typeof el.zIndex === "number" && Number.isFinite(el.zIndex);
  return Boolean(
    page.strokes?.some(hasZ) ||
      page.shapes?.some(hasZ) ||
      page.texts?.some(hasZ) ||
      page.images?.some(hasZ)
  );
}

export function getNextPageZIndex(page: PageData): number {
  let maxZ = 0;
  const check = (z: number | undefined): void => {
    if (typeof z === "number" && Number.isFinite(z) && z > maxZ) {
      maxZ = z;
    }
  };
  page.strokes?.forEach((s) => check(s.zIndex));
  page.shapes?.forEach((sh) => check(sh.zIndex));
  page.texts?.forEach((t) => check(t.zIndex));
  page.images?.forEach((img) => check(img.zIndex));
  return Math.floor(maxZ) + 1;
}

export function computePageCssZIndexMap(page: PageData): Map<string, number> {
  const sorted = getSortedPageElements(page);
  const map = new Map<string, number>();
  for (let i = 0; i < sorted.length; i++) {
    map.set(sorted[i].item.id, BASE_ELEMENT_CSS_Z + i);
  }
  return map;
}

export function computeLayerReorder(
  page: PageData,
  targetIds: ReadonlySet<string>,
  action: LayerAction
): LayerReorderEntry[] {
  if (targetIds.size === 0) {
    return [];
  }

  const sorted = getSortedPageElements(page);
  if (sorted.length <= 1) {
    return [];
  }

  const list = [...sorted];
  const isTarget = (entry: OrderedPageElement): boolean => targetIds.has(entry.item.id);

  if (action === "bringToFront") {
    const nonSelected = list.filter((entry) => !isTarget(entry));
    const selected = list.filter((entry) => isTarget(entry));
    list.length = 0;
    list.push(...nonSelected, ...selected);
  } else if (action === "sendToBack") {
    const selected = list.filter((entry) => isTarget(entry));
    const nonSelected = list.filter((entry) => !isTarget(entry));
    list.length = 0;
    list.push(...selected, ...nonSelected);
  } else if (action === "bringForward") {
    for (let i = list.length - 2; i >= 0; i--) {
      if (isTarget(list[i]) && !isTarget(list[i + 1])) {
        const temp = list[i];
        list[i] = list[i + 1];
        list[i + 1] = temp;
      }
    }
  } else if (action === "sendBackward") {
    for (let i = 1; i < list.length; i++) {
      if (isTarget(list[i]) && !isTarget(list[i - 1])) {
        const temp = list[i];
        list[i] = list[i - 1];
        list[i - 1] = temp;
      }
    }
  }

  const changes: LayerReorderEntry[] = [];
  for (let i = 0; i < list.length; i++) {
    const nextZ = i + 1;
    const prevZ = list[i].item.zIndex;
    if (prevZ !== nextZ) {
      changes.push({
        id: list[i].item.id,
        prevZ,
        nextZ
      });
    }
  }
  return changes;
}

export function applyPageZIndexMap(page: PageData, zIndexById: ReadonlyMap<string, number | undefined>): void {
  const apply = <T extends { id: string; zIndex?: number }>(arr: T[] | undefined): void => {
    if (!arr) {
      return;
    }
    for (const item of arr) {
      if (zIndexById.has(item.id)) {
        const z = zIndexById.get(item.id);
        if (z === undefined) {
          delete item.zIndex;
        } else {
          item.zIndex = z;
        }
      }
    }
  };
  apply(page.strokes);
  apply(page.shapes);
  apply(page.texts);
  apply(page.images);
}

export function partitionCanvasAndDomRuns(
  page: PageData,
  excludedStrokeIds?: ReadonlySet<string>,
  excludedShapeIds?: ReadonlySet<string>
): { canvasRuns: CanvasRenderRun[]; domCssZIndexMap: Map<string, number> } {
  const sorted = getSortedPageElements(page);
  const domCssZIndexMap = new Map<string, number>();
  const canvasRuns: CanvasRenderRun[] = [];
  let activeRun: CanvasRenderRun | null = null;

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i];
    const cssZ = BASE_ELEMENT_CSS_Z + i;

    if (entry.kind === "text" || entry.kind === "image") {
      domCssZIndexMap.set(entry.item.id, cssZ);
      if (activeRun && canvasRuns.length < MAX_CANVAS_SLICES) {
        activeRun = null;
      }
      continue;
    }

    if (entry.kind === "stroke" && excludedStrokeIds?.has(entry.item.id)) {
      continue;
    }
    if (entry.kind === "shape" && excludedShapeIds?.has(entry.item.id)) {
      continue;
    }

    if (!activeRun) {
      if (canvasRuns.length >= MAX_CANVAS_SLICES) {
        activeRun = canvasRuns[canvasRuns.length - 1];
      } else {
        activeRun = {
          strokes: [],
          shapes: [],
          zIndex: cssZ
        };
        canvasRuns.push(activeRun);
      }
    }

    if (entry.kind === "stroke") {
      activeRun.strokes.push(entry.item);
    } else {
      activeRun.shapes.push(entry.item);
    }
  }

  return { canvasRuns, domCssZIndexMap };
}

export type OrderedCanvasItem =
  | { kind: "stroke"; item: StrokeObject; effectiveZ: number; arrayIndex: number }
  | { kind: "shape"; item: ShapeObject; effectiveZ: number; arrayIndex: number };

export function getOrderedCanvasItems(
  strokes: StrokeObject[],
  shapes: ShapeObject[]
): OrderedCanvasItem[] | null {
  const hasExplicitZ =
    strokes.some((s) => typeof s.zIndex === "number" && Number.isFinite(s.zIndex)) ||
    shapes.some((sh) => typeof sh.zIndex === "number" && Number.isFinite(sh.zIndex));
  if (!hasExplicitZ) {
    return null;
  }

  const items: OrderedCanvasItem[] = [];
  for (let i = 0; i < shapes.length; i++) {
    items.push({
      kind: "shape",
      item: shapes[i],
      effectiveZ: getElementEffectiveZ(shapes[i].zIndex, "shape", i),
      arrayIndex: i
    });
  }
  for (let i = 0; i < strokes.length; i++) {
    items.push({
      kind: "stroke",
      item: strokes[i],
      effectiveZ: getElementEffectiveZ(strokes[i].zIndex, "stroke", i),
      arrayIndex: i
    });
  }
  items.sort((a, b) => {
    if (a.effectiveZ !== b.effectiveZ) {
      return a.effectiveZ - b.effectiveZ;
    }
    const rankDiff = LEGACY_KIND_RANK[a.kind] - LEGACY_KIND_RANK[b.kind];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.arrayIndex - b.arrayIndex;
  });
  return items;
}

