"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import {
  Hash,
  ShieldCheck,
  Eye,
  Download,
  X,
  Info,
  Check,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

/* ------------------------------------------------------------------ */
/* Types and constants                                                 */
/* ------------------------------------------------------------------ */

type NumberPosition = "top" | "bottom";
type NumberAlignment = "left" | "center" | "right";
type NumberFormat = "n" | "page" | "of" | "dash" | "paren" | "pageof";
type NumberFontSize = "small" | "medium" | "large";
type NumberMargin = "small" | "normal" | "large";

interface Settings {
  position: NumberPosition;
  alignment: NumberAlignment;
  format: NumberFormat;
  fontSize: NumberFontSize;
  margin: NumberMargin;
  start: number;
  skipFirst: boolean;
}

interface PDFFile {
  id: string;
  file: File;
  status: "loading" | "ready" | "error";
  pages: number;
  message: string;
}

type Thumb = { url: string; width: number; height: number };

const FONT_SIZES: Record<NumberFontSize, number> = {
  small: 9,
  medium: 11,
  large: 15,
};

const MARGINS: Record<NumberMargin, number> = {
  small: 24,
  normal: 36,
  large: 54,
};

const MAX_START = 999999;

const formatOptions: NumberFormat[] = [
  "n",
  "page",
  "of",
  "dash",
  "paren",
  "pageof",
];

const fontOptions: { id: NumberFontSize; name: string }[] = [
  { id: "small", name: "Small" },
  { id: "medium", name: "Medium" },
  { id: "large", name: "Large" },
];

const marginOptions: { id: NumberMargin; name: string }[] = [
  { id: "small", name: "Small" },
  { id: "normal", name: "Normal" },
  { id: "large", name: "Large" },
];

const positionGrid: {
  position: NumberPosition;
  alignment: NumberAlignment;
  label: string;
}[] = [
  { position: "top", alignment: "left", label: "Top left" },
  { position: "top", alignment: "center", label: "Top center" },
  { position: "top", alignment: "right", label: "Top right" },
  { position: "bottom", alignment: "left", label: "Bottom left" },
  { position: "bottom", alignment: "center", label: "Bottom center" },
  { position: "bottom", alignment: "right", label: "Bottom right" },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

const makeId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const baseName = (file: File) =>
  file.name
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim() || "document";

const isPasswordError = (err: unknown) =>
  typeof err === "object" &&
  err !== null &&
  (err as { name?: string }).name === "PasswordException";

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The text for one page. "of N" counts to the last number used, so a document
 * that starts at 5 and has 10 pages reads "5 of 14", not "5 of 10".
 */
function formatLabel(
  format: NumberFormat,
  number: number,
  lastNumber: number
): string {
  switch (format) {
    case "page":
      return `Page ${number}`;
    case "of":
      return `${number} of ${lastNumber}`;
    case "dash":
      return `- ${number} -`;
    case "paren":
      return `(${number})`;
    case "pageof":
      return `Page ${number} of ${lastNumber}`;
    default:
      return String(number);
  }
}

/** Parses the starting number box. */
function parseStart(text: string): { value: number; error: string | null } {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { value: 1, error: "Enter a whole number, like 1 or 5." };
  }
  const value = Number(trimmed);
  if (value < 1) return { value, error: "The starting number must be 1 or more." };
  if (value > MAX_START) {
    return { value, error: `Use a number up to ${MAX_START.toLocaleString()}.` };
  }
  return { value, error: null };
}

/* ------------------------------------------------------------------ */
/* PDF work                                                            */
/* ------------------------------------------------------------------ */

async function addPageNumbers(file: File, settings: Settings): Promise<Blob> {
  const bytes = await file.arrayBuffer();
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = pdf.getPages();
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  const size = FONT_SIZES[settings.fontSize];
  const margin = MARGINS[settings.margin];
  const lastNumber = settings.start + pages.length - 1;

  pages.forEach((page, index) => {
    if (settings.skipFirst && index === 0) return;

    const text = formatLabel(
      settings.format,
      settings.start + index,
      lastNumber
    );
    const textWidth = font.widthOfTextAtSize(text, size);

    // Work in the page as it is *displayed*: honour the visible area (crop
    // box) and any page rotation, then convert back to where the PDF stores it.
    const box = page.getCropBox();
    const rotation =
      (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
    const turned = rotation === 90 || rotation === 270;
    const shownW = turned ? box.height : box.width;
    const shownH = turned ? box.width : box.height;

    let X = margin;
    if (settings.alignment === "center") X = (shownW - textWidth) / 2;
    else if (settings.alignment === "right") X = shownW - textWidth - margin;

    const Y = settings.position === "bottom" ? margin : shownH - margin - size;

    let u: number;
    let v: number;
    switch (rotation) {
      case 90:
        u = box.width - Y;
        v = X;
        break;
      case 180:
        u = box.width - X;
        v = box.height - Y;
        break;
      case 270:
        u = Y;
        v = box.height - X;
        break;
      default:
        u = X;
        v = Y;
    }

    page.drawText(text, {
      x: box.x + u,
      y: box.y + v,
      size,
      font,
      color: rgb(0.25, 0.25, 0.25),
      rotate: degrees(rotation),
    });
  });

  const pdfBytes = await pdf.save();
  const arrayBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(arrayBuffer).set(pdfBytes);

  return new Blob([arrayBuffer], { type: "application/pdf" });
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function AddPageNumbersPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [position, setPosition] = useState<NumberPosition>("bottom");
  const [alignment, setAlignment] = useState<NumberAlignment>("center");
  const [format, setFormat] = useState<NumberFormat>("n");
  const [fontSize, setFontSize] = useState<NumberFontSize>("medium");
  const [margin, setMargin] = useState<NumberMargin>("normal");
  const [startText, setStartText] = useState("1");
  const [skipFirst, setSkipFirst] = useState(false);

  const [previewPage, setPreviewPage] = useState(1);
  const [previewThumb, setPreviewThumb] = useState<Thumb | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const docRef = useRef<{ id: string; promise: Promise<PDFDocumentProxy> } | null>(
    null
  );
  const thumbCache = useRef(new Map<number, Thumb>());
  const loadRef = useRef("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  const ready = pdfFile?.status === "ready";
  const totalPages = pdfFile?.pages ?? 0;
  const start = parseStart(startText);
  const canAdd = ready && !start.error && !isProcessing;

  const settings: Settings = {
    position,
    alignment,
    format,
    fontSize,
    margin,
    start: start.value,
    skipFirst,
  };
  const lastNumber = start.value + Math.max(totalPages, 1) - 1;

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  // Any setting change makes an earlier result out of date.
  useEffect(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  }, [position, alignment, format, fontSize, margin, startText, skipFirst, pdfFile?.id]);

  const releaseDoc = useCallback(() => {
    const entry = docRef.current;
    docRef.current = null;
    thumbCache.current.clear();
    entry?.promise.then((doc) => doc.loadingTask.destroy()).catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      releaseDoc();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, [releaseDoc]);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "170px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile]);

  const getThumb = useCallback(async (pageNumber: number): Promise<Thumb> => {
    const cached = thumbCache.current.get(pageNumber);
    if (cached) return cached;
    if (!docRef.current) throw new Error("No file");

    const doc = await docRef.current.promise;
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 360 / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvas,
      canvasContext: context,
      viewport,
    } as unknown as Parameters<typeof page.render>[0]).promise;
    page.cleanup();

    const thumb = {
      url: canvas.toDataURL("image/jpeg", 0.8),
      width: base.width,
      height: base.height,
    };
    thumbCache.current.set(pageNumber, thumb);
    return thumb;
  }, []);

  // Draw the page shown in the live preview.
  useEffect(() => {
    if (!ready) return;

    let cancelled = false;
    getThumb(previewPage)
      .then((thumb) => {
        if (!cancelled) setPreviewThumb(thumb);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [ready, previewPage, getThumb]);

  /* ---------- actions ---------- */

  const removeFile = () => {
    loadRef.current = "";
    releaseDoc();
    setPdfFile(null);
    setPreviewThumb(null);
    setPreviewPage(1);
    setIsProcessing(false);
  };

  const addFile = (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find(isPdf);

    if (!file) {
      showNotice("That file isn't a PDF. Please choose a PDF document.");
      return;
    }

    releaseDoc();

    const id = makeId();
    loadRef.current = id;
    setPreviewThumb(null);
    setPreviewPage(1);
    setPdfFile({ id, file, status: "loading", pages: 0, message: "" });

    const promise = (async () => {
      const data = new Uint8Array(await file.arrayBuffer());
      return getDocument({ data }).promise;
    })();
    docRef.current = { id, promise };

    promise
      .then((doc) => {
        if (loadRef.current !== id) return;
        setPdfFile((current) =>
          current && current.id === id
            ? { ...current, status: "ready", pages: doc.numPages }
            : current
        );
      })
      .catch((err) => {
        if (loadRef.current !== id) return;
        console.error("Could not read PDF:", err);
        setPdfFile((current) =>
          current && current.id === id
            ? {
                ...current,
                status: "error",
                message: isPasswordError(err)
                  ? "This PDF is password protected. Remove the password first, then try again."
                  : "This PDF couldn't be read. It may be damaged.",
              }
            : current
        );
      });
  };

  const stepStart = (delta: number) => {
    const current = parseStart(startText);
    const base = current.error ? 1 : current.value;
    setStartText(String(Math.min(MAX_START, Math.max(1, base + delta))));
  };

  const handleAdd = async () => {
    if (!pdfFile || !canAdd) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      setResultBlob(await addPageNumbers(pdfFile.file, settings));
    } catch (err) {
      console.error("Add page numbers failed:", err);
      const message = err instanceof Error ? err.message : "";
      setError(
        /encrypt/i.test(message)
          ? "This PDF is password protected. Remove the password first, then try again."
          : "Couldn't add page numbers. The PDF may be damaged."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;
    saveBlob(resultBlob, `${baseName(pdfFile.file)}-numbered.pdf`);
  };

  /* ---------- live preview ---------- */

  const previewSize = FONT_SIZES[fontSize];
  const previewMargin = MARGINS[margin];
  const previewNumberValue = start.value + previewPage - 1;
  const previewText = formatLabel(format, previewNumberValue, lastNumber);
  const previewSkipped = skipFirst && previewPage === 1;

  let overlayStyle: CSSProperties | null = null;
  if (previewThumb) {
    const W = previewThumb.width;
    const H = previewThumb.height;
    overlayStyle = {
      position: "absolute",
      whiteSpace: "nowrap",
      lineHeight: 1,
      color: "#404040",
      fontFamily: "Helvetica, Arial, sans-serif",
      fontSize: `${(previewSize / W) * 100}cqw`,
      ...(position === "bottom"
        ? { bottom: `${((previewMargin - previewSize * 0.2) / H) * 100}%` }
        : { top: `${((previewMargin + previewSize * 0.2) / H) * 100}%` }),
      ...(alignment === "left"
        ? { left: `${(previewMargin / W) * 100}%` }
        : alignment === "right"
          ? { right: `${(previewMargin / W) * 100}%` }
          : { left: "50%", transform: "translateX(-50%)" }),
    };
  }

  const previewCard = ready && (
    <div className="rounded-2xl border border-border bg-background p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Preview</h3>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
            disabled={previewPage <= 1}
            aria-label="Previous page"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30"
          >
            <ChevronLeft size={18} />
          </button>

          <span className="min-w-14 text-center text-xs text-muted" aria-live="polite">
            {previewPage} / {totalPages}
          </span>

          <button
            type="button"
            onClick={() => setPreviewPage((p) => Math.min(totalPages, p + 1))}
            disabled={previewPage >= totalPages}
            aria-label="Next page"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="mx-auto mt-3 flex max-h-[360px] w-full max-w-[240px] items-center justify-center lg:max-w-none">
        {previewThumb && overlayStyle ? (
          <div
            className="relative w-full overflow-hidden rounded-md border border-border bg-white shadow-sm"
            style={{
              aspectRatio: `${previewThumb.width} / ${previewThumb.height}`,
              containerType: "inline-size",
              maxHeight: 360,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewThumb.url}
              alt={`Page ${previewPage}`}
              draggable={false}
              className="h-full w-full object-contain"
            />
            {!previewSkipped && <span style={overlayStyle}>{previewText}</span>}
          </div>
        ) : (
          <div className="aspect-[3/4] w-full animate-pulse rounded-md bg-border/40" />
        )}
      </div>

      <p className="mt-2 text-center text-xs text-muted">
        {previewSkipped ? "No number on this page." : "How this page will look."}
      </p>
    </div>
  );

  /* ---------- action area (inline on desktop, fixed bar on phones) ---------- */

  const actions = (
    <div className="space-y-2">
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600"
        >
          {error}
        </p>
      )}

      {resultBlob ? (
        <>
          <p className="text-center text-xs text-muted">
            {plural(skipFirst ? totalPages - 1 : totalPages, "page")} numbered ·{" "}
            {formatSize(resultBlob.size)}
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(true)}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface px-4 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              <Eye size={16} className="shrink-0" />
              Preview<span className="lg:hidden"> PDF</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Download size={16} className="shrink-0" />
              Download<span className="lg:hidden"> PDF</span>
            </button>
          </div>

          <button
            type="button"
            onClick={removeFile}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-red-500"
          >
            Number another PDF
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={handleAdd}
          disabled={!canAdd}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isProcessing ? (
            <>
              <Loader2 size={16} className="animate-spin" />
              Adding page numbers...
            </>
          ) : (
            "Add page numbers"
          )}
        </button>
      )}
    </div>
  );

  const choiceClass = (active: boolean) =>
    `min-h-11 touch-manipulation rounded-lg px-2 text-sm lg:min-h-10 font-medium transition-colors ${
      active
        ? "bg-primary text-primary-foreground"
        : "text-muted hover:bg-surface-secondary"
    }`;

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Edit PDF"
        title="Add Page Numbers"
        description="Add clean, customizable page numbers to your PDF."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a PDF to add page numbers."
            buttonLabel="Choose PDF"
            helperText="PDF files only"
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              {/* File header */}
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Hash size={21} />
                </div>

                <div className="min-w-0 flex-1">
                  <h2 className="line-clamp-2 break-all text-sm font-semibold">
                    {pdfFile.file.name}
                  </h2>
                  <p
                    className={`text-xs ${
                      pdfFile.status === "error" ? "text-red-600" : "text-muted"
                    }`}
                    role={pdfFile.status === "error" ? "alert" : undefined}
                  >
                    {pdfFile.status === "ready"
                      ? `${plural(totalPages, "page")} · ${formatSize(pdfFile.file.size)}`
                      : pdfFile.status === "loading"
                        ? "Reading your PDF..."
                        : pdfFile.message}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  aria-label="Remove PDF"
                  className="-m-1 shrink-0 rounded-lg p-3 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500 sm:m-0 sm:p-2"
                >
                  <X size={18} />
                </button>
              </div>

              {pdfFile.status === "loading" && (
                <div className="mt-8 flex items-center justify-center gap-2 text-sm text-muted">
                  <Loader2 size={16} className="animate-spin" />
                  Loading pages...
                </div>
              )}

              {ready && (
                <div className="mt-5 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
                  {/* Left column on large screens. Wrappers vanish on phones so the order below applies. */}
                  <div className="contents lg:grid lg:grid-cols-2 lg:content-start lg:gap-5">
                    {/* Format */}
                    <div className="order-2 lg:order-none lg:col-span-2">
                      <div>
                        <h3 className="mb-3 text-sm font-semibold">Number format</h3>

                        <div
                          role="radiogroup"
                          aria-label="Number format"
                          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                        >
                          {formatOptions.map((option) => {
                            const active = format === option;
                            return (
                              <button
                                key={option}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                disabled={isProcessing}
                                onClick={() => setFormat(option)}
                                className={`relative min-h-12 touch-manipulation lg:min-h-11 rounded-xl border px-2 text-sm font-medium transition-colors ${
                                  active
                                    ? "border-primary bg-primary/10"
                                    : "border-border bg-background text-muted hover:bg-surface-secondary"
                                }`}
                              >
                                {active && (
                                  <Check size={13} className="absolute right-1.5 top-1.5" />
                                )}
                                {formatLabel(option, start.value, lastNumber)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                    {/* Position */}
                    <div className="order-3 lg:order-none lg:col-span-2">
                      <div>
                        <h3 className="mb-3 text-sm font-semibold">Position</h3>

                        <div
                          role="radiogroup"
                          aria-label="Number position"
                          className="grid grid-cols-3 grid-rows-[auto_minmax(3rem,1fr)_auto] lg:grid-rows-[auto_minmax(2rem,1fr)_auto] gap-1.5 rounded-xl border border-border bg-background p-2"
                        >
                          {positionGrid.slice(0, 3).map((cell) => (
                            <PositionButton
                              key={cell.label}
                              cell={cell}
                              active={position === cell.position && alignment === cell.alignment}
                              disabled={isProcessing}
                              onPick={() => {
                                setPosition(cell.position);
                                setAlignment(cell.alignment);
                              }}
                            />
                          ))}

                          <div className="col-span-3 flex items-center justify-center rounded-md border border-dashed border-border text-xs text-muted">
                            Page content
                          </div>

                          {positionGrid.slice(3).map((cell) => (
                            <PositionButton
                              key={cell.label}
                              cell={cell}
                              active={position === cell.position && alignment === cell.alignment}
                              disabled={isProcessing}
                              onPick={() => {
                                setPosition(cell.position);
                                setAlignment(cell.alignment);
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                    {/* Size and margin */}
                    <div className="order-4 lg:order-none lg:col-span-2">
                      <div className="grid gap-5 sm:grid-cols-2">
                        <div>
                          <h3 className="mb-2 text-sm font-semibold">Font size</h3>
                          <div
                            role="radiogroup"
                            aria-label="Font size"
                            className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-background p-1"
                          >
                            {fontOptions.map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                role="radio"
                                aria-checked={fontSize === option.id}
                                disabled={isProcessing}
                                onClick={() => setFontSize(option.id)}
                                className={choiceClass(fontSize === option.id)}
                              >
                                {option.name}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <h3 className="mb-2 text-sm font-semibold">Margin</h3>
                          <div
                            role="radiogroup"
                            aria-label="Distance from the page edge"
                            className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-background p-1"
                          >
                            {marginOptions.map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                role="radio"
                                aria-checked={margin === option.id}
                                disabled={isProcessing}
                                onClick={() => setMargin(option.id)}
                                className={choiceClass(margin === option.id)}
                              >
                                {option.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                    {/* Starting number: one horizontal strip */}
                    <div className="order-5 lg:order-none lg:col-span-2">
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
                        <label
                          htmlFor="start-number"
                          className="text-sm font-semibold"
                        >
                          Starting number
                        </label>

                        <div className="flex items-stretch gap-1.5">
                          <button
                            type="button"
                            onClick={() => stepStart(-1)}
                            disabled={isProcessing}
                            aria-label="Decrease starting number"
                            className="flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg border border-border bg-surface transition-colors hover:bg-surface-secondary"
                          >
                            <Minus size={15} />
                          </button>

                          <input
                            id="start-number"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            value={startText}
                            disabled={isProcessing}
                            onChange={(event) => setStartText(event.target.value)}
                            aria-invalid={Boolean(start.error)}
                            className={`h-10 w-20 rounded-lg border bg-surface-secondary px-2 text-center text-base outline-none transition focus:border-primary sm:text-sm ${
                              start.error ? "border-red-500" : "border-border"
                            }`}
                          />

                          <button
                            type="button"
                            onClick={() => stepStart(1)}
                            disabled={isProcessing}
                            aria-label="Increase starting number"
                            className="flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg border border-border bg-surface transition-colors hover:bg-surface-secondary"
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      </div>

                      {start.error && (
                        <p role="alert" className="mt-2 text-xs text-red-600">
                          {start.error}
                        </p>
                      )}
                    </div>

                    {/* Skip first page: one horizontal strip */}
                    <div className="order-6 lg:order-none lg:col-span-2">
                      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
                        <input
                          type="checkbox"
                          checked={skipFirst}
                          disabled={isProcessing}
                          onChange={(event) => setSkipFirst(event.target.checked)}
                          className="h-5 w-5 shrink-0 accent-[var(--color-primary,currentColor)]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">
                            Don't number the first page
                          </span>
                          <span className="block text-xs text-muted">
                            Good for a cover. Page 2 still shows the next number.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>

                  {/* Right column: live preview and the action buttons, kept in view while scrolling */}
                  <div className="contents lg:sticky lg:top-0 lg:flex lg:flex-col lg:gap-6 lg:self-start">
                    <div className="order-1 lg:order-none">{previewCard}</div>
                    {!isPhone && (
                      <div className="order-7 lg:order-none">{actions}</div>
                    )}
                  </div>
                </div>
              )}

            </section>
          )
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <>
            <ShieldCheck size={15} />
            Files are processed locally in your browser.
          </>
        }
      />

      {pdfFile &&
        ready &&
        isPhone &&
        createPortal(
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
            {actions}
          </div>,
          document.body
        )}

      {isPreviewOpen && resultBlob && (
        <PdfPreview
          pdfBlob={resultBlob}
          onClose={() => setIsPreviewOpen(false)}
          onDownload={handleDownload}
        />
      )}

      {notice &&
        createPortal(
          <div
            role="alert"
            className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-sm items-start gap-2 rounded-xl border border-border bg-surface p-3 text-sm shadow-lg"
          >
            <Info size={16} className="mt-0.5 shrink-0" />
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice("")}
              aria-label="Dismiss"
              className="-m-1 shrink-0 rounded p-1 text-muted"
            >
              <X size={14} />
            </button>
          </div>,
          document.body
        )}
    </>
  );
}

function PositionButton({
  cell,
  active,
  disabled,
  onPick,
}: {
  cell: { position: NumberPosition; alignment: NumberAlignment; label: string };
  active: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={cell.label}
      title={cell.label}
      disabled={disabled}
      onClick={onPick}
      className={`flex h-11 touch-manipulation items-center rounded-md border lg:h-10 transition-colors ${
        cell.alignment === "left"
          ? "justify-start pl-3"
          : cell.alignment === "right"
            ? "justify-end pr-3"
            : "justify-center"
      } ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-surface text-muted hover:bg-surface-secondary"
      }`}
    >
      <span className="text-xs font-semibold">{active ? "1" : "·"}</span>
    </button>
  );
}