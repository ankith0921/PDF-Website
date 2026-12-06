"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import {
  X,
  Download,
  LoaderCircle,
  FileText,
  ZoomIn,
  ZoomOut,
  ChevronUp,
  ChevronDown,
  ArrowUpToLine,
  ArrowDownToLine,
  PanelLeft,
  Maximize2,
  Scan,
} from "lucide-react";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

type FitMode = "custom" | "fit-width" | "fit-page";

interface PdfPreviewProps {
  pdfBlob: Blob | null;
  onClose: () => void;
  onDownload: () => void;
}

interface PageEntry {
  pageNumber: number;
  baseWidth: number;
  baseHeight: number;
  renderedZoom: number | null;
  wrapper: HTMLDivElement;
  inner: HTMLDivElement;
  canvas: HTMLCanvasElement;
  label: HTMLSpanElement;
  renderTask: ReturnType<
    Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]
  > | null;
}

interface ThumbnailEntry {
  pageNumber: number;
  baseWidth: number;
  baseHeight: number;
  rendered: boolean;
  button: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  renderTask: ReturnType<
    Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]
  > | null;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

export default function PdfPreview({
  pdfBlob,
  onClose,
  onDownload,
}: PdfPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const thumbnailsContainerRef = useRef<HTMLDivElement>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(() =>
    typeof window !== "undefined" && window.innerWidth < 640 ? 0.5 : 1
  );
  const [fitMode, setFitMode] = useState<FitMode>("custom");
  const [thumbnailsOpen, setThumbnailsOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );

  const pagesRef = useRef<PageEntry[]>([]);
  const thumbnailsRef = useRef<ThumbnailEntry[]>([]);
  const zoomRef = useRef(zoom);
  const fitModeRef = useRef<FitMode>(fitMode);
  const activeRenderCountRef = useRef(0);
  const visiblePagesRef = useRef<Set<number>>(new Set());
  const renderPageAtZoomRef = useRef<
    (entry: PageEntry, targetZoom: number) => Promise<void>
  >(async () => {});

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    fitModeRef.current = fitMode;
  }, [fitMode]);

  useEffect(() => {
    setPageInput(String(currentPage));

    // Keep active thumbnail highlighted & scrolled into view
    thumbnailsRef.current.forEach((thumb) => {
      const isActive = thumb.pageNumber === currentPage;
      thumb.button.dataset.active = isActive ? "true" : "false";
      if (isActive) {
        thumb.button.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }
    });
  }, [currentPage]);

  // Compute scale factor (relative to 100% base scale) for custom, fit-width, or fit-page
  const getEffectiveZoom = useCallback(
    (baseWidth: number, baseHeight: number, mode: FitMode, customZoom: number) => {
      const container = containerRef.current;
      if (!container) return customZoom;

      const isMobile = container.clientWidth < 640;
      const horizontalPad = isMobile ? 24 : 48;
      const verticalPad = isMobile ? 24 : 48;
      const availW = Math.max(160, container.clientWidth - horizontalPad);
      const availH = Math.max(160, container.clientHeight - verticalPad);

      if (mode === "fit-width") {
        return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, availW / baseWidth));
      }

      if (mode === "fit-page") {
        const widthRatio = availW / baseWidth;
        const heightRatio = availH / baseHeight;
        return Math.min(
          MAX_ZOOM,
          Math.max(MIN_ZOOM, Math.min(widthRatio, heightRatio))
        );
      }

      return customZoom;
    },
    []
  );

  // Apply instant CSS transform scaling while queuing crisp re-renders for nearby pages
  const applyLayout = useCallback(
    (mode: FitMode, customZoom: number, rerenderVisibleOnly = true) => {
      const entries = pagesRef.current;
      for (const entry of entries) {
        const targetZoom = getEffectiveZoom(
          entry.baseWidth,
          entry.baseHeight,
          mode,
          customZoom
        );
        const displayWidth = Math.round(entry.baseWidth * targetZoom);
        const displayHeight = Math.round(entry.baseHeight * targetZoom);

        entry.wrapper.style.width = `${displayWidth}px`;
        entry.wrapper.style.height = `${displayHeight}px`;

        entry.inner.style.width = `${displayWidth}px`;
        entry.inner.style.height = `${displayHeight}px`;

        if (
          entry.renderedZoom !== null &&
          entry.renderedZoom !== targetZoom &&
          entry.canvas.width > 0 &&
          entry.canvas.height > 0
        ) {
          const ratio = targetZoom / entry.renderedZoom;
          entry.canvas.style.transformOrigin = "top left";
          entry.canvas.style.transform = `scale(${ratio})`;
        } else {
          entry.canvas.style.transform = "";
        }

        const shouldRender =
          !rerenderVisibleOnly || visiblePagesRef.current.has(entry.pageNumber);

        if (shouldRender && entry.renderedZoom !== targetZoom) {
          void renderPageAtZoomRef.current(entry, targetZoom);
        }
      }
    },
    [getEffectiveZoom]
  );

  const zoomIn = () => {
    setFitMode("custom");
    setZoom((current) =>
      Math.min(MAX_ZOOM, Number((current + ZOOM_STEP).toFixed(2)))
    );
  };

  const zoomOut = () => {
    setFitMode("custom");
    setZoom((current) =>
      Math.max(MIN_ZOOM, Number((current - ZOOM_STEP).toFixed(2)))
    );
  };

  const resetZoom = () => {
    setFitMode("custom");
    setZoom(typeof window !== "undefined" && window.innerWidth < 640 ? 0.5 : 1);
  };

  const selectFitWidth = () => {
    setFitMode("fit-width");
  };

  const selectFitPage = () => {
    setFitMode("fit-page");
  };

  const scrollToPage = useCallback(
    (targetPage: number, behavior: ScrollBehavior = "smooth") => {
      if (!numPages) return;
      const clamped = Math.min(numPages, Math.max(1, targetPage));
      const entry = pagesRef.current[clamped - 1];
      if (!entry || !containerRef.current) return;

      entry.wrapper.scrollIntoView({
        behavior,
        block: "start",
      });
      setCurrentPage(clamped);
      setPageInput(String(clamped));
    },
    [numPages]
  );

  const scrollToTop = () => {
    containerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    setCurrentPage(1);
  };

  const scrollToBottom = () => {
    const container = containerRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    if (numPages > 0) {
      setCurrentPage(numPages);
    }
  };

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (Number.isNaN(parsed)) {
      setPageInput(String(currentPage));
      return;
    }
    scrollToPage(parsed);
    pageInputRef.current?.blur();
  };

  // Load the PDF document.
  useEffect(() => {
    if (!pdfBlob) return;

    let cancelled = false;
    let loadingTask: ReturnType<typeof getDocument> | null = null;

    const loadPdf = async () => {
      try {
        setLoading(true);
        setError("");
        setPdf(null);
        setNumPages(0);
        setCurrentPage(1);
        setPageInput("1");
        pagesRef.current = [];
        thumbnailsRef.current = [];
        visiblePagesRef.current.clear();

        const buffer = await pdfBlob.arrayBuffer();
        const data = new Uint8Array(buffer);

        if (cancelled) return;

        loadingTask = getDocument({ data });
        const document = await loadingTask.promise;

        if (cancelled) {
          return;
        }

        setPdf(document);
        setNumPages(document.numPages);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;

        console.error("PDF preview failed:", err);
        setError("Unable to load the PDF preview.");
        setLoading(false);
      }
    };

    void loadPdf();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [pdfBlob]);

  // Build main pages & observe visibility/active page.
  useEffect(() => {
    if (!pdf || !containerRef.current) return;

    let cancelled = false;
    const container = containerRef.current;
    container.innerHTML = "";
    pagesRef.current = [];
    visiblePagesRef.current.clear();
    activeRenderCountRef.current = 0;
    setRendering(false);

    const renderPageAtZoom = async (entry: PageEntry, targetZoom: number) => {
      if (cancelled) return;

      if (entry.renderTask) {
        try {
          entry.renderTask.cancel();
        } catch {
          // Ignore cancellation errors
        }
        entry.renderTask = null;
      }

      activeRenderCountRef.current += 1;
      setRendering(true);

      try {
        const page = await pdf.getPage(entry.pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: targetZoom });
        const maxDpr = window.innerWidth < 640 ? 2 : 3;
        const outputScale = Math.min(window.devicePixelRatio || 1, maxDpr);

        const context = entry.canvas.getContext("2d");
        if (!context) throw new Error("Canvas context unavailable");

        entry.canvas.width = Math.max(
          1,
          Math.floor(viewport.width * outputScale)
        );
        entry.canvas.height = Math.max(
          1,
          Math.floor(viewport.height * outputScale)
        );
        entry.canvas.style.width = `${viewport.width}px`;
        entry.canvas.style.height = `${viewport.height}px`;
        entry.canvas.style.transform = "";
        entry.canvas.style.transformOrigin = "";

        const transform =
          outputScale !== 1
            ? [outputScale, 0, 0, outputScale, 0, 0]
            : undefined;

        const task = page.render({
          canvas: entry.canvas,
          canvasContext: context,
          viewport,
          transform,
        });

        entry.renderTask = task;
        await task.promise;

        if (!cancelled) {
          entry.renderedZoom = targetZoom;
          entry.label.classList.add("hidden");
        }
      } catch (err: unknown) {
        const isCancelled =
          err instanceof Error && err.name === "RenderingCancelledException";
        if (!cancelled && !isCancelled) {
          console.error(`Page ${entry.pageNumber} rendering failed:`, err);
          entry.label.textContent = `Unable to render page ${entry.pageNumber}.`;
          entry.label.classList.remove("hidden");
        }
      } finally {
        if (entry.renderTask) {
          entry.renderTask = null;
        }
        activeRenderCountRef.current = Math.max(
          0,
          activeRenderCountRef.current - 1
        );
        if (!cancelled && activeRenderCountRef.current === 0) {
          setRendering(false);
        }
      }
    };

    renderPageAtZoomRef.current = renderPageAtZoom;

    const renderObserver = new IntersectionObserver(
      (entries) => {
        for (const obsEntry of entries) {
          const wrapper = obsEntry.target as HTMLDivElement;
          const pageNumber = Number(wrapper.dataset.page);
          const pageEntry = pagesRef.current[pageNumber - 1];
          if (!pageEntry) continue;

          if (obsEntry.isIntersecting) {
            visiblePagesRef.current.add(pageNumber);
            const targetZoom = getEffectiveZoom(
              pageEntry.baseWidth,
              pageEntry.baseHeight,
              fitModeRef.current,
              zoomRef.current
            );
            if (pageEntry.renderedZoom !== targetZoom) {
              void renderPageAtZoom(pageEntry, targetZoom);
            }
          } else {
            visiblePagesRef.current.delete(pageNumber);
          }
        }
      },
      {
        root: container,
        rootMargin: "800px 0px",
        threshold: 0,
      }
    );

    const ratioByPage = new Map<number, number>();
    const activePageObserver = new IntersectionObserver(
      (entries) => {
        for (const obsEntry of entries) {
          const pageNumber = Number(
            (obsEntry.target as HTMLDivElement).dataset.page
          );
          if (obsEntry.isIntersecting) {
            ratioByPage.set(pageNumber, obsEntry.intersectionRatio);
          } else {
            ratioByPage.delete(pageNumber);
          }
        }

        if (ratioByPage.size === 0) return;

        let bestPage = 1;
        let bestRatio = -1;
        for (const [pageNum, ratio] of ratioByPage.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = pageNum;
          }
        }
        setCurrentPage(bestPage);
      },
      {
        root: container,
        threshold: [0, 0.25, 0.5, 0.75, 1],
      }
    );

    const createPages = async () => {
      try {
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          if (cancelled) return;

          const page = await pdf.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const initialZoom = getEffectiveZoom(
            baseViewport.width,
            baseViewport.height,
            fitModeRef.current,
            zoomRef.current
          );
          const displayWidth = Math.round(baseViewport.width * initialZoom);
          const displayHeight = Math.round(baseViewport.height * initialZoom);

          const wrapper = document.createElement("div");
          wrapper.className =
            "relative mx-auto mb-4 sm:mb-6 flex shrink-0 items-center justify-center bg-surface";
          wrapper.dataset.page = String(pageNumber);
          wrapper.style.width = `${displayWidth}px`;
          wrapper.style.height = `${displayHeight}px`;

          const inner = document.createElement("div");
          inner.className = "relative overflow-hidden";
          inner.style.width = `${displayWidth}px`;
          inner.style.height = `${displayHeight}px`;

          const canvas = document.createElement("canvas");
          canvas.className = "block rounded-sm bg-white shadow-xl";

          const label = document.createElement("span");
          label.className =
            "pointer-events-none absolute inset-x-0 top-3 text-center text-xs text-muted";
          label.textContent = `Page ${pageNumber}`;

          inner.appendChild(canvas);
          wrapper.appendChild(inner);
          wrapper.appendChild(label);
          container.appendChild(wrapper);

          const entry: PageEntry = {
            pageNumber,
            baseWidth: baseViewport.width,
            baseHeight: baseViewport.height,
            renderedZoom: null,
            wrapper,
            inner,
            canvas,
            label,
            renderTask: null,
          };

          pagesRef.current.push(entry);
          renderObserver.observe(wrapper);
          activePageObserver.observe(wrapper);
        }
      } catch (err) {
        if (!cancelled) {
          console.error("PDF page setup failed:", err);
          setError("Unable to display the PDF pages.");
        }
      }
    };

    void createPages();

    return () => {
      cancelled = true;
      renderObserver.disconnect();
      activePageObserver.disconnect();

      for (const entry of pagesRef.current) {
        if (entry.renderTask) {
          try {
            entry.renderTask.cancel();
          } catch {
            // Ignore cancellation errors
          }
        }
      }
      pagesRef.current = [];
    };
  }, [pdf, getEffectiveZoom]);

  // Build & lazy-render sidebar thumbnails
  useEffect(() => {
    const thumbContainer = thumbnailsContainerRef.current;
    if (!pdf || !thumbContainer || !thumbnailsOpen) return;

    let cancelled = false;
    thumbContainer.innerHTML = "";
    thumbnailsRef.current = [];

    const renderThumbnail = async (thumb: ThumbnailEntry) => {
      if (cancelled || thumb.rendered) return;
      thumb.rendered = true;

      try {
        const page = await pdf.getPage(thumb.pageNumber);
        if (cancelled) return;

        const targetThumbWidth = window.innerWidth < 640 ? 96 : 132;
        const scale = targetThumbWidth / thumb.baseWidth;
        const viewport = page.getViewport({ scale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        const context = thumb.canvas.getContext("2d");
        if (!context) return;

        thumb.canvas.width = Math.max(
          1,
          Math.floor(viewport.width * outputScale)
        );
        thumb.canvas.height = Math.max(
          1,
          Math.floor(viewport.height * outputScale)
        );
        thumb.canvas.style.width = `${Math.round(viewport.width)}px`;
        thumb.canvas.style.height = `${Math.round(viewport.height)}px`;

        const transform =
          outputScale !== 1
            ? [outputScale, 0, 0, outputScale, 0, 0]
            : undefined;

        const task = page.render({
          canvas: thumb.canvas,
          canvasContext: context,
          viewport,
          transform,
        });

        thumb.renderTask = task;
        await task.promise;
      } catch (err: unknown) {
        const isCancelled =
          err instanceof Error && err.name === "RenderingCancelledException";
        if (!cancelled && !isCancelled) {
          thumb.rendered = false;
        }
      } finally {
        thumb.renderTask = null;
      }
    };

    const thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const obsEntry of entries) {
          if (!obsEntry.isIntersecting) continue;
          const pageNum = Number(
            (obsEntry.target as HTMLButtonElement).dataset.page
          );
          const thumb = thumbnailsRef.current[pageNum - 1];
          if (thumb && !thumb.rendered) {
            thumbObserver.unobserve(obsEntry.target);
            void renderThumbnail(thumb);
          }
        }
      },
      {
        root: thumbContainer,
        rootMargin: "300px 0px",
        threshold: 0,
      }
    );

    const createThumbnails = async () => {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        if (cancelled) return;

        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const thumbWidth = window.innerWidth < 640 ? 96 : 132;
        const thumbHeight = Math.round(
          (baseViewport.height / baseViewport.width) * thumbWidth
        );
        const isActive = pageNumber === currentPage;

        const button = document.createElement("button");
        button.type = "button";
        button.dataset.page = String(pageNumber);
        button.dataset.active = isActive ? "true" : "false";
        button.className =
          "group flex w-full flex-col items-center gap-1.5 rounded-xl border p-2 transition-colors border-transparent hover:bg-surface-secondary data-[active=true]:border-primary data-[active=true]:bg-primary/10";

        button.addEventListener("click", () => {
          scrollToPage(pageNumber);
          if (window.innerWidth < 640) {
            setThumbnailsOpen(false);
          }
        });

        const canvas = document.createElement("canvas");
        canvas.className =
          "block rounded-sm bg-white shadow-sm ring-1 ring-border";
        canvas.style.width = `${thumbWidth}px`;
        canvas.style.height = `${thumbHeight}px`;

        const caption = document.createElement("span");
        caption.className =
          "text-[11px] font-medium text-muted group-data-[active=true]:text-primary";
        caption.textContent = String(pageNumber);

        button.appendChild(canvas);
        button.appendChild(caption);
        thumbContainer.appendChild(button);

        const entry: ThumbnailEntry = {
          pageNumber,
          baseWidth: baseViewport.width,
          baseHeight: baseViewport.height,
          rendered: false,
          button,
          canvas,
          renderTask: null,
        };

        thumbnailsRef.current.push(entry);
        thumbObserver.observe(button);
      }
    };

    void createThumbnails();

    return () => {
      cancelled = true;
      thumbObserver.disconnect();
      for (const thumb of thumbnailsRef.current) {
        if (thumb.renderTask) {
          try {
            thumb.renderTask.cancel();
          } catch {
            // Ignore cancellation errors
          }
        }
      }
      thumbnailsRef.current = [];
    };
  }, [pdf, thumbnailsOpen, scrollToPage]); // currentPage synced via effect above

  // Recalculate layout when fitMode or custom zoom changes
  useEffect(() => {
    if (!pagesRef.current.length) return;
    applyLayout(fitMode, zoom, true);
  }, [fitMode, zoom, applyLayout]);

  // Recalculate layout automatically when the preview container resizes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const resizeObserver = new ResizeObserver(() => {
      if (!pagesRef.current.length) return;
      applyLayout(fitModeRef.current, zoomRef.current, true);
    });

    resizeObserver.observe(container);
    return () => {
      resizeObserver.disconnect();
    };
  }, [applyLayout, pdf]);

  if (!pdfBlob) return null;

  const displayPercentage =
    fitMode === "fit-width"
      ? "Fit W"
      : fitMode === "fit-page"
        ? "Fit P"
        : `${Math.round(zoom * 100)}%`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="PDF preview"
    >
      <div className="flex h-[95dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl sm:h-[92dvh]">
        {/* Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setThumbnailsOpen((prev) => !prev)}
              aria-pressed={thumbnailsOpen}
              aria-label="Toggle page thumbnails"
              title="Toggle page thumbnails"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                thumbnailsOpen
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border bg-surface-secondary text-muted hover:text-foreground"
              }`}
            >
              <PanelLeft size={18} />
            </button>

            <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-secondary sm:flex">
              <FileText size={18} />
            </div>

            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">PDF Preview</h2>
              <p className="truncate text-xs text-muted">
                {numPages ? `${numPages} pages` : "Loading document..."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Fit-to-Width & Fit-to-Page Presets */}
            <div className="flex items-center rounded-full border border-border p-0.5">
              <button
                type="button"
                onClick={selectFitWidth}
                aria-pressed={fitMode === "fit-width"}
                title="Fit to width"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-xs font-medium transition-colors sm:px-2.5 ${
                  fitMode === "fit-width"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted hover:bg-surface-secondary hover:text-foreground"
                }`}
              >
                <Maximize2 size={14} />
                <span className="hidden sm:inline">Fit Width</span>
              </button>

              <button
                type="button"
                onClick={selectFitPage}
                aria-pressed={fitMode === "fit-page"}
                title="Fit to page"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-xs font-medium transition-colors sm:px-2.5 ${
                  fitMode === "fit-page"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted hover:bg-surface-secondary hover:text-foreground"
                }`}
              >
                <Scan size={14} />
                <span className="hidden sm:inline">Fit Page</span>
              </button>
            </div>

            {/* Custom Zoom Controls */}
            <div className="flex items-center rounded-full border border-border">
              <button
                type="button"
                onClick={zoomOut}
                disabled={fitMode === "custom" && zoom <= MIN_ZOOM}
                aria-label="Zoom out"
                title="Zoom out"
                className="rounded-l-full p-1.5 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30 sm:p-2"
              >
                <ZoomOut size={16} className="sm:h-[17px] sm:w-[17px]" />
              </button>

              <button
                type="button"
                onClick={resetZoom}
                title="Reset zoom to default"
                className="min-w-11 px-1.5 text-xs font-medium text-muted hover:text-foreground sm:min-w-14 sm:px-2"
              >
                {displayPercentage}
              </button>

              <button
                type="button"
                onClick={zoomIn}
                disabled={fitMode === "custom" && zoom >= MAX_ZOOM}
                aria-label="Zoom in"
                title="Zoom in"
                className="rounded-r-full p-1.5 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30 sm:p-2"
              >
                <ZoomIn size={16} className="sm:h-[17px] sm:w-[17px]" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="rounded-full p-1.5 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground sm:p-2"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Body: Collapsible Thumbnail Drawer + Main Scroll Area */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {thumbnailsOpen && (
            <>
              <div
                onClick={() => setThumbnailsOpen(false)}
                aria-hidden="true"
                className="fixed inset-0 z-10 bg-black/30 sm:hidden"
              />
              <aside
                aria-label="Page thumbnails"
                className="relative z-20 flex w-32 shrink-0 flex-col border-r border-border bg-background sm:w-44 sm:bg-surface-secondary/30"
              >
                <div className="border-b border-border px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Page Previews
                </div>
                <div
                  ref={thumbnailsContainerRef}
                  className="flex flex-1 flex-col items-center gap-2 overflow-y-auto p-2 sm:p-3"
                />
              </aside>
            </>
          )}

          {/* Main Preview Area */}
          <div
            ref={containerRef}
            className="relative min-h-0 flex-1 overflow-auto bg-surface-secondary/50 p-3 sm:p-6"
          >
            {loading && (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
                <LoaderCircle size={18} className="animate-spin" />
                Loading PDF...
              </div>
            )}

            {rendering && (
              <div className="sticky top-2 left-1/2 z-10 w-fit -translate-x-1/2 rounded-full bg-background/90 px-3 py-2 text-xs text-muted shadow">
                Rendering pages...
              </div>
            )}

            {error && (
              <p className="text-center text-sm text-red-500">{error}</p>
            )}
          </div>
        </div>

        {/* Footer controls */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          {/* Page Jump, Step & Top/Bottom Controls */}
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={scrollToTop}
              disabled={!numPages || currentPage <= 1}
              aria-label={
                numPages ? "Jump to first page (Page 1)" : "Scroll to top"
              }
              title={
                numPages ? "Jump to first page (Page 1)" : "Scroll to top"
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:opacity-30 sm:px-2.5 sm:py-2"
            >
              <ArrowUpToLine size={16} />
              <span className="hidden md:inline">Top</span>
            </button>

            <div className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

            <button
              type="button"
              onClick={() => scrollToPage(currentPage - 1)}
              disabled={!numPages || currentPage <= 1}
              aria-label={
                currentPage > 1
                  ? `Previous page (Page ${currentPage - 1})`
                  : "Previous page"
              }
              title={
                currentPage > 1
                  ? `Previous page (Page ${currentPage - 1})`
                  : "Previous page"
              }
              className="rounded-full border border-border p-1.5 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:opacity-30 sm:p-2"
            >
              <ChevronUp size={16} />
            </button>

            <form
              onSubmit={handlePageSubmit}
              className="flex items-center gap-1 text-xs text-muted sm:gap-1.5"
            >
              <span className="hidden xs:inline sm:inline">Page</span>
              <input
                ref={pageInputRef}
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => setPageInput(String(currentPage))}
                disabled={!numPages}
                aria-label="Current page number"
                className="w-11 rounded-md border border-border bg-background px-1.5 py-1 text-center text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-40 sm:w-12 sm:px-2"
              />
              <span>{numPages ? `/ ${numPages}` : ""}</span>
            </form>

            <button
              type="button"
              onClick={() => scrollToPage(currentPage + 1)}
              disabled={!numPages || currentPage >= numPages}
              aria-label={
                numPages && currentPage < numPages
                  ? `Next page (Page ${currentPage + 1})`
                  : "Next page"
              }
              title={
                numPages && currentPage < numPages
                  ? `Next page (Page ${currentPage + 1})`
                  : "Next page"
              }
              className="rounded-full border border-border p-1.5 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:opacity-30 sm:p-2"
            >
              <ChevronDown size={16} />
            </button>

            <div className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

            <button
              type="button"
              onClick={scrollToBottom}
              disabled={!numPages || currentPage >= numPages}
              aria-label={
                numPages
                  ? `Jump to last page (Page ${numPages})`
                  : "Scroll to bottom"
              }
              title={
                numPages
                  ? `Jump to last page (Page ${numPages})`
                  : "Scroll to bottom"
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:opacity-30 sm:px-2.5 sm:py-2"
            >
              <ArrowDownToLine size={16} />
              <span className="hidden md:inline">Bottom</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onDownload}
            disabled={!pdf}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40 sm:gap-2 sm:px-5 sm:py-2.5 sm:text-sm"
          >
            <Download size={15} className="sm:h-4 sm:w-4" />
            <span>Download</span>
            <span className="hidden sm:inline">PDF</span>
          </button>
        </footer>
      </div>
    </div>
  );
}