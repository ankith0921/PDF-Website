
"use client";

import { useEffect, useRef, useState } from "react";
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
} from "lucide-react";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

interface PdfPreviewProps {
  pdfBlob: Blob | null;
  onClose: () => void;
  onDownload: () => void;
}

export default function PdfPreview({
  pdfBlob,
  onClose,
  onDownload,
}: PdfPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(0.75);

  const zoomIn = () => {
    setZoom((current) => Math.min(2.5, current + 0.25));
  };

  const zoomOut = () => {
    setZoom((current) => Math.max(0.5, current - 0.25));
  };

  const resetZoom = () => {
    setZoom(1);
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

        const buffer = await pdfBlob.arrayBuffer();
        const data = new Uint8Array(buffer);

        if (cancelled) return;

        loadingTask = getDocument({ data });

        const document = await loadingTask.promise;

        if (cancelled) {
          await document.destroy();
          return;
        }

        setPdf(document);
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

  // Render visible pages as they approach the scroll viewport.
  useEffect(() => {
    if (!pdf || !containerRef.current) return;

    let cancelled = false;
    let activeRenderCount = 0;
    const observerTasks = new Map<
      number,
      ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]>
    >();

    const container = containerRef.current;
    container.innerHTML = "";

    const observer = new IntersectionObserver(
      async (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || cancelled) continue;

          const wrapper = entry.target as HTMLDivElement;
          const pageNumber = Number(wrapper.dataset.page);
          if (!pageNumber || wrapper.dataset.rendered === "true") continue;

          wrapper.dataset.rendered = "true";
          observer.unobserve(wrapper);
          activeRenderCount += 1;
          setRendering(true);

          try {
            const page = await pdf.getPage(pageNumber);
            if (cancelled) return;

            const baseViewport = page.getViewport({ scale: 1 });
            const availableWidth = container.clientWidth - 48;
            const fitScale = Math.min(1.5, availableWidth / baseViewport.width);
            const scale = fitScale * zoom;
            const viewport = page.getViewport({ scale });

            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");
            if (!context) throw new Error("Canvas context unavailable");

            canvas.width = viewport.width;
            canvas.height = viewport.height;
            canvas.className =
              "block max-w-none h-auto rounded-sm bg-white shadow-xl";

            wrapper.style.aspectRatio =
              `${viewport.width} / ${viewport.height}`;
            wrapper.style.width = `${viewport.width}px`;
            wrapper.innerHTML = "";
            wrapper.appendChild(canvas);

            const task = page.render({
              canvas,
              canvasContext: context,
              viewport,
            });

            observerTasks.set(pageNumber, task);
            await task.promise;
          } catch (err) {
            if (!cancelled) {
              console.error(`Page ${pageNumber} rendering failed:`, err);
              wrapper.dataset.rendered = "false";
              wrapper.textContent = "Unable to render this page.";
            }
          } finally {
            observerTasks.delete(pageNumber);
            activeRenderCount -= 1;
            if (!cancelled && activeRenderCount === 0) {
              setRendering(false);
            }
          }
        }
      },
      {
        root: container,
        rootMargin: "800px 0px",
        threshold: 0,
      }
    );

    const createPages = async () => {
      try {
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          if (cancelled) return;

          const page = await pdf.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale: 1 });

          const wrapper = document.createElement("div");
          wrapper.className =
            "relative mx-auto mb-6 flex items-center justify-center bg-surface";
          wrapper.dataset.page = String(pageNumber);
          wrapper.dataset.rendered = "false";
          wrapper.style.width = "100%";
          wrapper.style.maxWidth = "800px";
          wrapper.style.aspectRatio =
            `${viewport.width} / ${viewport.height}`;

          const label = document.createElement("span");
          label.className = "absolute top-3 text-xs text-muted";
          label.textContent = `Page ${pageNumber}`;

          wrapper.appendChild(label);
          container.appendChild(wrapper);
          observer.observe(wrapper);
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
      observer.disconnect();

      observerTasks.forEach((task) => task.cancel());
      observerTasks.clear();
    };
  }, [pdf, zoom]);

  if (!pdfBlob) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="PDF preview"
    >
      <div className="flex h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-secondary">
              <FileText size={18} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">PDF Preview</h2>
              <p className="text-xs text-muted">
                {pdf ? `${pdf.numPages} pages` : "Loading document..."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-full border border-border">
              <button
                type="button"
                onClick={zoomOut}
                disabled={zoom <= 0.5}
                aria-label="Zoom out"
                title="Zoom out"
                className="rounded-l-full p-2 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30"
              >
                <ZoomOut size={17} />
              </button>

              <button
                type="button"
                onClick={resetZoom}
                title="Reset zoom"
                className="min-w-14 px-2 text-xs font-medium text-muted hover:text-foreground"
              >
                {Math.round(zoom * 100)}%
              </button>

              <button
                type="button"
                onClick={zoomIn}
                disabled={zoom >= 2.5}
                aria-label="Zoom in"
                title="Zoom in"
                className="rounded-r-full p-2 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30"
              >
                <ZoomIn size={17} />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="rounded-full p-2 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Preview area */}
        <div
          ref={containerRef}
          className="relative flex min-h-0 flex-1 flex-col items-center gap-6 overflow-y-auto bg-surface-secondary/50 p-4 sm:p-6"
        >
          {loading && (
            <div className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle size={18} className="animate-spin" />
              Loading PDF...
            </div>
          )}

          {rendering && (
            <div className="sticky top-2 z-10 rounded-full bg-background/90 px-3 py-2 text-xs text-muted shadow">
              Rendering pages...
            </div>
          )}

          {error && <p className="text-sm text-red-500">{error}</p>}
        </div>

        {/* Footer controls */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-6">
          <span className="text-xs text-muted">
            {pdf ? `${pdf.numPages} pages` : "Loading document..."}
          </span>

          <button
            type="button"
            onClick={onDownload}
            disabled={!pdf}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40"
          >
            <Download size={16} />
            Download PDF
          </button>
        </footer>
      </div>
    </div>
  );
}
