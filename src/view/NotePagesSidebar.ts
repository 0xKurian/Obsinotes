import { App, TFile, setIcon } from "obsidian";
import { PageData } from "../types";
import { PageManager } from "../model/PageManager";
import { PdfBackgroundManager } from "../pdf/PdfBackgroundManager";
import { StrokeGeometry } from "../ink/StrokeGeometry";
import { ShapeRecognizer } from "../shape/ShapeRecognizer";
import { TemplateRenderer } from "../renderer/TemplateRenderer";
import { getSortedPageElements, hasExplicitPageZIndex } from "../model/LayerOrder";

export interface NotePagesSidebarDelegate {
  app: App;
  getPageManager(): PageManager | null;
  getCurrentPageNumber(): number;
  getPdfBackgroundManager(): PdfBackgroundManager;
  getPageFrame(pageNumber: number): HTMLElement | null;
  resolveResourcePath(vaultPath: string): string;
  renderDocument(): void;
  requestSave(): void;
  scrollToPage(pageNumber: number): void;
  deletePageAndSyncDom(pageId: string): void;
  onTogglePageBookmark?(pageId: string): void;
  onRenamePage?(pageId: string, nextTitle: string): void;
  onOpenGridOverview?(): void;
  registerDomEvent<K extends keyof HTMLElementEventMap>(
    el: HTMLElement,
    type: K,
    callback: (ev: HTMLElementEventMap[K]) => void
  ): void;
}

export function renderPageVectorPreview(
  ctx: CanvasRenderingContext2D,
  page: PageData,
  previewWidth: number,
  previewHeight: number,
  pageFrame?: HTMLElement | null
): void {
  const scaleX = previewWidth / page.dimensions.width;
  const scaleY = previewHeight / page.dimensions.height;

  ctx.save();
  ctx.scale(scaleX, scaleY);

  const drawTextPreview = (text: PageData["texts"][number]): void => {
    const w = text.width || 100;
    const h = text.height || 30;
    if (text.isSticky) {
      ctx.save();
      ctx.fillStyle = text.backgroundColor || "#fef08a";
      ctx.strokeStyle = "rgba(0, 0, 0, 0.15)";
      ctx.lineWidth = 1;
      ctx.fillRect(text.x, text.y, w, h);
      ctx.strokeRect(text.x, text.y, w, h);
      ctx.restore();
    }
    if (text.content && text.content.trim().length > 0) {
      ctx.save();
      ctx.fillStyle = text.color || "#1e293b";
      const fontSize = Math.max(8, text.fontSize || 14);
      ctx.font = `${text.italic ? "italic " : ""}${text.fontWeight || "normal"} ${fontSize}px ${text.fontFamily || "sans-serif"}`;
      ctx.textBaseline = "top";
      const lines = text.content.split("\n");
      const pad = text.isSticky ? 8 : 4;
      const lineHeight = fontSize * 1.25;
      for (let i = 0; i < lines.length; i++) {
        const lineY = text.y + pad + i * lineHeight;
        if (lineY + fontSize > text.y + h) {
          break;
        }
        ctx.fillText(lines[i], text.x + pad, lineY, Math.max(10, w - pad * 2));
      }
      ctx.restore();
    }
  };

  const drawImagePreview = (imgObj: PageData["images"][number]): void => {
    const imgEl = pageFrame?.querySelector<HTMLImageElement>(
      `.notepages-image-frame[data-image-id="${imgObj.id}"] img`
    );
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      ctx.save();
      if (typeof imgObj.opacity === "number") {
        ctx.globalAlpha = imgObj.opacity;
      }
      ctx.drawImage(imgEl, imgObj.x, imgObj.y, imgObj.width, imgObj.height);
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = "rgba(148, 163, 184, 0.25)";
      ctx.strokeStyle = "rgba(100, 116, 139, 0.5)";
      ctx.lineWidth = 1.5;
      ctx.fillRect(imgObj.x, imgObj.y, imgObj.width, imgObj.height);
      ctx.strokeRect(imgObj.x, imgObj.y, imgObj.width, imgObj.height);
      ctx.restore();
    }
  };

  if (hasExplicitPageZIndex(page)) {
    const sorted = getSortedPageElements(page);
    for (const entry of sorted) {
      if (entry.kind === "stroke") {
        StrokeGeometry.renderStroke(ctx, entry.item);
      } else if (entry.kind === "shape") {
        ShapeRecognizer.renderShape(ctx, entry.item);
      } else if (entry.kind === "text") {
        drawTextPreview(entry.item);
      } else {
        drawImagePreview(entry.item);
      }
    }
    ctx.restore();
    return;
  }

  for (const stroke of page.strokes) {
    if (stroke.tool === "highlighter") {
      StrokeGeometry.renderStroke(ctx, stroke);
    }
  }
  for (const shape of page.shapes) {
    ShapeRecognizer.renderShape(ctx, shape);
  }
  for (const stroke of page.strokes) {
    if (stroke.tool !== "highlighter") {
      StrokeGeometry.renderStroke(ctx, stroke);
    }
  }
  if (Array.isArray(page.texts)) {
    for (const text of page.texts) {
      drawTextPreview(text);
    }
  }
  if (Array.isArray(page.images)) {
    for (const imgObj of page.images) {
      drawImagePreview(imgObj);
    }
  }
  ctx.restore();
}

export class NotePagesSidebar {
  private delegate: NotePagesSidebarDelegate;
  sidebarEl!: HTMLElement;
  sidebarListEl!: HTMLElement;
  private filterMode: "all" | "bookmarked" = "all";
  private filterQuery: string = "";
  private filterAllBtn?: HTMLButtonElement;
  private filterBookmarkedBtn?: HTMLButtonElement;
  private filterSearchInput?: HTMLInputElement;
  thumbnailElements: Map<number, HTMLElement> = new Map();
  thumbnailCanvasMap: Map<string, HTMLCanvasElement> = new Map();
  thumbnailIntersectionObserver: IntersectionObserver | null = null;
  draggedPageIndex: number | null = null;
  dirtyPageThumbnails: Set<string> = new Set();

  constructor(delegate: NotePagesSidebarDelegate) {
    this.delegate = delegate;
  }

  build(parentEl: HTMLElement): void {
    this.sidebarEl = parentEl.createDiv({
      cls: "notepages-sidebar"
    });

    const sidebarHeader = this.sidebarEl.createDiv({
      cls: "notepages-sidebar-header"
    });
    sidebarHeader.createSpan({ text: "Pages" });

    const headerActions = sidebarHeader.createDiv({
      cls: "notepages-sidebar-header-actions"
    });
    const gridBtn = headerActions.createEl("button", {
      cls: "notepages-icon-btn"
    });
    gridBtn.setAttribute("type", "button");
    setIcon(gridBtn, "layout-grid");
    gridBtn.setAttribute("title", "Open page grid overview");
    this.delegate.registerDomEvent(gridBtn, "click", () => {
      this.delegate.onOpenGridOverview?.();
    });

    const filtersBar = this.sidebarEl.createDiv({
      cls: "notepages-sidebar-filters"
    });
    const filterPills = filtersBar.createDiv({
      cls: "notepages-sidebar-filter-pills"
    });
    this.filterAllBtn = filterPills.createEl("button", {
      cls: "notepages-filter-pill is-active",
      text: "All"
    });
    this.filterAllBtn.setAttribute("type", "button");
    this.delegate.registerDomEvent(this.filterAllBtn, "click", () => {
      this.setFilterMode("all");
    });

    this.filterBookmarkedBtn = filterPills.createEl("button", {
      cls: "notepages-filter-pill",
      text: "Starred"
    });
    this.filterBookmarkedBtn.setAttribute("type", "button");
    this.filterBookmarkedBtn.setAttribute("title", "Show bookmarked pages only");
    this.delegate.registerDomEvent(this.filterBookmarkedBtn, "click", () => {
      this.setFilterMode("bookmarked");
    });

    this.filterSearchInput = filtersBar.createEl("input", {
      cls: "notepages-sidebar-search",
      type: "search"
    });
    this.filterSearchInput.setAttribute("placeholder", "Filter pages...");
    this.filterSearchInput.setAttribute("aria-label", "Filter pages by number or title");
    this.delegate.registerDomEvent(this.filterSearchInput, "input", () => {
      this.filterQuery = this.filterSearchInput?.value ?? "";
      this.applyFilters();
    });

    this.sidebarListEl = this.sidebarEl.createDiv({
      cls: "notepages-sidebar-list"
    });

    if (typeof IntersectionObserver !== "undefined") {
      this.thumbnailIntersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              const card = entry.target as HTMLElement;
              const pageId = card.dataset.pageId;
              const pageIndex = Number(card.dataset.pageIndex);
              const pageManager = this.delegate.getPageManager();
              const page = (pageId ? pageManager?.getPage(pageId) : null) ?? pageManager?.getPages()[pageIndex];
              if (page && card.dataset.rendered !== "true") {
                card.dataset.rendered = "true";
                this.updateThumbnailStrokes(page);
              }
            }
          }
        },
        {
          root: this.sidebarListEl,
          rootMargin: "250px 0px"
        }
      );
    }
  }

  toggle(): void {
    if (this.sidebarEl) {
      if (this.sidebarEl.hasClass("is-collapsed")) {
        this.sidebarEl.removeClass("is-collapsed");
        this.refreshDirtyThumbnails();
      } else {
        this.sidebarEl.addClass("is-collapsed");
      }
    }
  }

  refreshDirtyThumbnails(): void {
    if (this.dirtyPageThumbnails.size === 0) {
      return;
    }
    const pm = this.delegate.getPageManager();
    if (!pm) return;

    const pageIds = Array.from(this.dirtyPageThumbnails);
    this.dirtyPageThumbnails.clear();
    for (const pageId of pageIds) {
      const page = pm.getPage(pageId);
      if (page) {
        this.updateThumbnailStrokes(page);
      }
    }
  }

  renderThumbnail(page: PageData, index: number): void {
    const card = this.sidebarListEl.createDiv({
      cls: "notepages-thumbnail-card"
    });
    card.setAttribute("draggable", "true");
    card.dataset.pageIndex = String(index);
    card.dataset.pageId = page.id;

    if (page.pageNumber === this.delegate.getCurrentPageNumber()) {
      card.addClass("is-active");
    }
    this.thumbnailElements.set(page.pageNumber, card);

    const isLandscape = page.orientation === "landscape";
    const preview = card.createDiv({
      cls: isLandscape ? "notepages-thumbnail-preview is-landscape" : "notepages-thumbnail-preview"
    });
    preview.style.backgroundColor = page.template.backgroundColor;

    const onCardEl = <K extends keyof HTMLElementEventMap>(
      el: HTMLElement,
      type: K,
      callback: (ev: HTMLElementEventMap[K]) => void
    ) => {
      if (typeof el.addEventListener === "function") {
        el.addEventListener(type, callback as EventListener);
      } else {
        this.delegate.registerDomEvent(el, type, callback);
      }
    };

    const bookmarkBtn = preview.createEl("button", {
      cls: page.bookmarked ? "notepages-bookmark-badge is-bookmarked" : "notepages-bookmark-badge"
    });
    bookmarkBtn.setAttribute("type", "button");
    setIcon(bookmarkBtn, "star");
    bookmarkBtn.setAttribute("title", page.bookmarked ? "Remove bookmark" : "Bookmark page");
    onCardEl(bookmarkBtn, "click", (e) => {
      e.stopPropagation();
      this.delegate.onTogglePageBookmark?.(page.id);
    });

    const previewCanvas = preview.createEl("canvas", {
      cls: "notepages-thumbnail-canvas"
    });
    const previewWidth = isLandscape ? 160 : 120;
    const previewHeight = isLandscape ? 113 : 170;
    previewCanvas.width = previewWidth;
    previewCanvas.height = previewHeight;
    this.thumbnailCanvasMap.set(page.id, previewCanvas);

    if (this.thumbnailIntersectionObserver) {
      this.thumbnailIntersectionObserver.observe(card);
    } else {
      this.updateThumbnailStrokes(page);
    }

    const footer = card.createDiv({
      cls: "notepages-thumbnail-footer"
    });

    const labelEl = footer.createDiv({
      cls: "notepages-thumbnail-label",
      text: this.formatPageLabel(page)
    });
    labelEl.setAttribute("title", "Double-click to rename page");
    onCardEl(labelEl, "dblclick", (e) => {
      e.stopPropagation();
      this.startInlineRename(page.id, labelEl);
    });

    if (!this.matchesFilter(page)) {
      card.addClass("is-filtered-out");
    }

    const thumbActions = footer.createDiv({
      cls: "notepages-thumbnail-actions"
    });

    const duplicateThumbBtn = thumbActions.createEl("button", {
      cls: "notepages-icon-btn"
    });
    setIcon(duplicateThumbBtn, "copy");
    duplicateThumbBtn.setAttribute("title", "Duplicate");
    onCardEl(duplicateThumbBtn, "click", (e) => {
      e.stopPropagation();
      const pageManager = this.delegate.getPageManager();
      if (pageManager) {
        const dup = pageManager.duplicatePage(page.id);
        if (dup) {
          this.delegate.renderDocument();
          this.delegate.requestSave();
          this.delegate.scrollToPage(dup.pageNumber);
        }
      }
    });

    const pageManager = this.delegate.getPageManager();
    if (pageManager && pageManager.getPageCount() > 1) {
      this.appendDeleteButtonToThumbnail(thumbActions, page.id);
    }

    onCardEl(card, "click", () => {
      const pm = this.delegate.getPageManager();
      const pageToScroll = pm?.getPage(page.id);
      if (pageToScroll) {
        this.delegate.scrollToPage(pageToScroll.pageNumber);
      }
    });

    onCardEl(card, "dragstart", (e: DragEvent) => {
      const currentIndex = Number(card.dataset.pageIndex);
      this.draggedPageIndex = currentIndex;
      card.addClass("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.setData("text/plain", String(currentIndex));
        e.dataTransfer.effectAllowed = "move";
      }
    });

    onCardEl(card, "dragover", (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "move";
      }

      const rect = card.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        card.addClass("drag-over-top");
        card.removeClass("drag-over-bottom");
      } else {
        card.addClass("drag-over-bottom");
        card.removeClass("drag-over-top");
      }
    });

    onCardEl(card, "dragleave", () => {
      card.removeClass("drag-over-top");
      card.removeClass("drag-over-bottom");
    });

    onCardEl(card, "drop", (e: DragEvent) => {
      e.preventDefault();
      card.removeClass("drag-over-top");
      card.removeClass("drag-over-bottom");

      const currentIndex = Number(card.dataset.pageIndex);
      const pm = this.delegate.getPageManager();
      if (this.draggedPageIndex === null || this.draggedPageIndex === currentIndex || !pm) {
        return;
      }

      const rect = card.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      let targetIndex = currentIndex;
      if (this.draggedPageIndex < currentIndex) {
        targetIndex = e.clientY < midY ? currentIndex - 1 : currentIndex;
      } else {
        targetIndex = e.clientY < midY ? currentIndex : currentIndex + 1;
      }
      targetIndex = Math.max(0, Math.min(pm.getPageCount() - 1, targetIndex));
      if (targetIndex === this.draggedPageIndex) {
        return;
      }

      const success = pm.reorderPages(this.draggedPageIndex, targetIndex);
      if (success) {
        this.delegate.renderDocument();
        this.delegate.requestSave();
        this.delegate.scrollToPage(targetIndex + 1);
      }
    });

    onCardEl(card, "dragend", () => {
      card.removeClass("is-dragging");
      card.removeClass("drag-over-top");
      card.removeClass("drag-over-bottom");
      this.draggedPageIndex = null;
    });
  }

  appendDeleteButtonToThumbnail(actionsEl: HTMLElement, pageId: string): void {
    if (actionsEl.querySelector('.notepages-icon-btn[title="Delete"]')) {
      return;
    }
    const deleteThumbBtn = actionsEl.createEl("button", {
      cls: "notepages-icon-btn"
    });
    setIcon(deleteThumbBtn, "trash-2");
    deleteThumbBtn.setAttribute("title", "Delete");
    const onDelClick = (e: MouseEvent) => {
      e.stopPropagation();
      this.delegate.deletePageAndSyncDom(pageId);
    };
    if (typeof deleteThumbBtn.addEventListener === "function") {
      deleteThumbBtn.addEventListener("click", onDelClick);
    } else {
      this.delegate.registerDomEvent(deleteThumbBtn, "click", onDelClick);
    }
  }

  updateThumbnailStrokes(page: PageData): void {
    if (this.sidebarEl && this.sidebarEl.hasClass("is-collapsed")) {
      this.dirtyPageThumbnails.add(page.id);
      return;
    }

    const previewCanvas = this.thumbnailCanvasMap.get(page.id);
    if (!previewCanvas) {
      return;
    }

    const isLandscape = page.orientation === "landscape";
    const previewWidth = isLandscape ? 160 : 120;
    const previewHeight = isLandscape ? 113 : 170;

    const ctx = previewCanvas.getContext("2d");
    if (!ctx) {
      return;
    }

    ctx.clearRect(0, 0, previewWidth, previewHeight);

    const pageFrame = this.delegate.getPageFrame(page.pageNumber);
    if (page.pdfSource?.svgPath) {
      const svgFile = this.delegate.app.vault.getAbstractFileByPath(page.pdfSource.svgPath);
      if (svgFile instanceof TFile) {
        const img = new Image();
        img.onload = () => {
          if (this.thumbnailCanvasMap.get(page.id) !== previewCanvas) {
            return;
          }
          ctx.drawImage(img, 0, 0, previewWidth, previewHeight);
          this.drawThumbnailStrokesOnly(ctx, page, previewWidth, previewHeight);
        };
        img.onerror = () => {
          if (this.thumbnailCanvasMap.get(page.id) !== previewCanvas) {
            return;
          }
          this.drawThumbnailStrokesOnly(ctx, page, previewWidth, previewHeight);
        };
        img.src = this.delegate.resolveResourcePath(svgFile.path);
        return;
      }
    }

    const pdfCanvas = pageFrame?.querySelector("canvas.notepages-pdf-canvas") as HTMLCanvasElement | null;
    if (page.pdfSource && pdfCanvas && pdfCanvas.width > 1 && pdfCanvas.height > 1 && pdfCanvas.dataset.rendered === "true") {
      ctx.drawImage(pdfCanvas, 0, 0, previewWidth, previewHeight);
      this.drawThumbnailStrokesOnly(ctx, page, previewWidth, previewHeight);
    } else if (page.pdfSource) {
      void this.delegate.getPdfBackgroundManager().renderPdfToCanvas(
        page.pdfSource.pdfPath,
        page.pdfSource.pageIndex,
        previewCanvas,
        previewWidth,
        previewHeight
      ).then((ok) => {
        if (ok) {
          this.drawThumbnailStrokesOnly(ctx, page, previewWidth, previewHeight);
        }
      });
    } else {
      const templateCanvas = pageFrame?.querySelector<HTMLCanvasElement>("canvas.notepages-template-layer");
      if (templateCanvas && templateCanvas.width > 0 && templateCanvas.height > 0) {
        ctx.drawImage(templateCanvas, 0, 0, previewWidth, previewHeight);
      } else {
        const offscreen = createEl("canvas");
        offscreen.width = page.dimensions.width;
        offscreen.height = page.dimensions.height;
        TemplateRenderer.renderTemplate(offscreen, page.dimensions, page.template);
        ctx.drawImage(offscreen, 0, 0, previewWidth, previewHeight);
      }
      this.drawThumbnailStrokesOnly(ctx, page, previewWidth, previewHeight);
    }
  }

  private drawThumbnailStrokesOnly(
    ctx: CanvasRenderingContext2D,
    page: PageData,
    previewWidth: number,
    previewHeight: number
  ): void {
    const pageFrame = this.delegate.getPageFrame(page.pageNumber);
    renderPageVectorPreview(ctx, page, previewWidth, previewHeight, pageFrame);
  }

  updateActivePage(pageNumber: number): void {
    this.thumbnailElements.forEach((el, num) => {
      if (num === pageNumber) {
        el.addClass("is-active");
      } else {
        el.removeClass("is-active");
      }
    });
  }

  removeThumbnail(pageId: string): void {
    this.dirtyPageThumbnails.delete(pageId);
    const thumbCard = this.sidebarListEl?.querySelector<HTMLElement>(`[data-page-id="${pageId}"]`);
    if (thumbCard && this.thumbnailIntersectionObserver) {
      this.thumbnailIntersectionObserver.unobserve(thumbCard);
    }
    const thumbCanvas = this.thumbnailCanvasMap.get(pageId);
    if (thumbCanvas) {
      thumbCanvas.width = 0;
      thumbCanvas.height = 0;
      this.thumbnailCanvasMap.delete(pageId);
    }
    if (thumbCard) {
      const extraThumbCanvases = thumbCard.querySelectorAll("canvas");
      extraThumbCanvases.forEach((c) => {
        c.width = 0;
        c.height = 0;
      });
      thumbCard.remove();
    }
  }

  renumberThumbnails(pages: PageData[]): void {
    this.thumbnailElements.clear();
    for (let index = 0; index < pages.length; index++) {
      const p = pages[index];
      const card = this.sidebarListEl?.querySelector<HTMLElement>(`[data-page-id="${p.id}"]`);
      if (card) {
        card.dataset.pageIndex = String(index);
        const label = card.querySelector(".notepages-thumbnail-label");
        if (label) {
          label.textContent = this.formatPageLabel(p);
        }
        this.refreshPageCardMeta(p);
        this.thumbnailElements.set(p.pageNumber, card);
      }
    }

    if (pages.length <= 1) {
      const loneCard = this.sidebarListEl?.querySelector(".notepages-thumbnail-card");
      const delBtn = loneCard?.querySelector('.notepages-icon-btn[title="Delete"]');
      delBtn?.remove();
    }
  }

  getThumbnailActionsEl(pageId: string): HTMLElement | null {
    const card = this.sidebarListEl?.querySelector(`[data-page-id="${pageId}"]`);
    return (card?.querySelector(".notepages-thumbnail-actions") as HTMLElement | null) ?? null;
  }

  refreshPageCardMeta(page: PageData): void {
    const card = this.sidebarListEl?.querySelector<HTMLElement>(`[data-page-id="${page.id}"]`);
    if (!card) {
      return;
    }
    const label = card.querySelector(".notepages-thumbnail-label");
    if (label && !label.querySelector("input")) {
      label.textContent = this.formatPageLabel(page);
    }
    const bookmarkBtn = card.querySelector(".notepages-bookmark-badge");
    if (bookmarkBtn) {
      bookmarkBtn.toggleClass("is-bookmarked", Boolean(page.bookmarked));
      bookmarkBtn.setAttribute("title", page.bookmarked ? "Remove bookmark" : "Bookmark page");
    }
    card.toggleClass("is-filtered-out", !this.matchesFilter(page));
  }

  private setFilterMode(mode: "all" | "bookmarked"): void {
    this.filterMode = mode;
    this.filterAllBtn?.toggleClass("is-active", mode === "all");
    this.filterBookmarkedBtn?.toggleClass("is-active", mode === "bookmarked");
    this.applyFilters();
  }

  private applyFilters(): void {
    const pm = this.delegate.getPageManager();
    if (!pm || !this.sidebarListEl) {
      return;
    }
    let visibleCount = 0;
    for (const page of pm.getPages()) {
      const matches = this.matchesFilter(page);
      if (matches) {
        visibleCount++;
      }
      const card = this.sidebarListEl.querySelector<HTMLElement>(`[data-page-id="${page.id}"]`);
      if (card) {
        card.toggleClass("is-filtered-out", !matches);
      }
    }
    let emptyEl = this.sidebarListEl.querySelector<HTMLElement>(".notepages-sidebar-empty");
    if (visibleCount === 0) {
      if (!emptyEl) {
        emptyEl = this.sidebarListEl.createDiv({ cls: "notepages-sidebar-empty" });
      }
      emptyEl.setText(
        this.filterMode === "bookmarked" ? "No bookmarked pages match" : "No pages match your search"
      );
      emptyEl.removeClass("is-hidden");
    } else if (emptyEl) {
      emptyEl.addClass("is-hidden");
    }
  }

  private matchesFilter(page: PageData): boolean {
    if (this.filterMode === "bookmarked" && !page.bookmarked) {
      return false;
    }
    const query = this.filterQuery.trim().toLowerCase();
    if (!query) {
      return true;
    }
    const label = this.formatPageLabel(page).toLowerCase();
    return label.includes(query) || String(page.pageNumber).includes(query);
  }

  private formatPageLabel(page: PageData): string {
    const title = page.title?.trim();
    return title && title.length > 0 ? `${page.pageNumber}. ${title}` : `Page ${page.pageNumber}`;
  }

  private startInlineRename(pageId: string, labelEl: HTMLElement): void {
    const pm = this.delegate.getPageManager();
    const page = pm?.getPage(pageId);
    if (!page || labelEl.querySelector("input")) {
      return;
    }
    const initialTitle = page.title ?? "";
    labelEl.empty();
    const input = labelEl.createEl("input", {
      cls: "notepages-thumbnail-rename-input",
      type: "text"
    });
    input.value = initialTitle;
    input.setAttribute("placeholder", `Page ${page.pageNumber}`);
    input.focus();
    input.select();

    let finished = false;
    const commit = (save: boolean) => {
      if (finished) {
        return;
      }
      finished = true;
      const nextVal = input.value.trim();
      const latestPage = this.delegate.getPageManager()?.getPage(pageId);
      labelEl.empty();
      if (save && nextVal !== initialTitle.trim()) {
        labelEl.textContent = latestPage
          ? this.formatPageLabel({ ...latestPage, title: nextVal || undefined })
          : nextVal;
        this.delegate.onRenamePage?.(pageId, nextVal);
      } else if (latestPage) {
        labelEl.textContent = this.formatPageLabel(latestPage);
      }
    };

    input.addEventListener("click", (ev) => {
      ev.stopPropagation();
    });
    input.addEventListener("keydown", (ev: KeyboardEvent) => {
      ev.stopPropagation();
      if (ev.key === "Enter") {
        ev.preventDefault();
        commit(true);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        commit(false);
      }
    });
    input.addEventListener("blur", () => {
      commit(true);
    });
  }

  clear(): void {
    this.dirtyPageThumbnails.clear();
    this.thumbnailCanvasMap.forEach((c) => {
      c.width = 0;
      c.height = 0;
    });
    if (this.sidebarListEl) {
      this.sidebarListEl.empty();
    }
    this.thumbnailElements.clear();
    this.thumbnailCanvasMap.clear();
    this.thumbnailIntersectionObserver?.disconnect();
  }

  destroy(): void {
    this.clear();
    this.thumbnailIntersectionObserver = null;
  }
}
