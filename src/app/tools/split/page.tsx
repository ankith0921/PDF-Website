"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  FileText,
  X,
  ShieldCheck,
  Scissors,
  Layers,
  Files,
  ChevronDown,
  Eye,
  Download,
  Check,
  RotateCcw,
  LayoutGrid,
  ChevronRight,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";

type SplitMode = "extract" | "all" | "every";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

interface ParsedPages {
  pages: number[]; // zero-based, in the order the user typed them
  error: string | null;
  empty: boolean;
}

function parsePages(text: string, pageCount: number): ParsedPages {
  const cleaned = text
    .replace(/[–—]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .trim();

  if (!cleaned) return { pages: [], error: null, empty: true };

  const pages = new Set<number>();
  let error: string | null = null;
  const noun = pageCount === 1 ? "page" : "pages";

  for (const token of cleaned.split(/[,;\s]+/).filter(Boolean)) {
    const range = token.match(/^(\d+)-(\d+)$/);
    const single = token.match(/^\d+$/);

    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);

      if (start > end) {
        error ??= `"${token}" is backwards. Write it as ${end}-${start}.`;
        continue;
      }
      if (start < 1 || end > pageCount) {
        const bad = start < 1 ? start : end;
        error ??= `Page ${bad} doesn't exist. This PDF has ${pageCount} ${noun}.`;
        continue;
      }
      for (let p = start; p <= end; p++) pages.add(p - 1);
    } else if (single) {
      const page = Number(token);
      if (page < 1 || page > pageCount) {
        error ??= `Page ${page} doesn't exist. This PDF has ${pageCount} ${noun}.`;
        continue;
      }
      pages.add(page - 1);
    } else {
      error ??= `"${token}" isn't a page number or range.`;
    }
  }

  return { pages: Array.from(pages), error, empty: false };
}

/** [0,1,2,4,6,7] -> "1-3, 5, 7-8" (keeps the order, joins consecutive runs) */
function formatPages(pages: number[]): string {
  const parts: string[] = [];

  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    parts.push(j > i ? `${pages[i] + 1}-${pages[j] + 1}` : `${pages[i] + 1}`);
    i = j + 1;
  }

  return parts.join(", ");
}

/** Page groups for "every N pages": [[0,1,2],[3,4,5],[6]] */
function chunkPages(total: number, size: number): number[][] {
  const groups: number[][] = [];
  for (let start = 0; start < total; start += size) {
    groups.push(
      Array.from({ length: Math.min(size, total - start) }, (_, i) => start + i)
    );
  }
  return groups;
}

const rangeLabel = (group: number[]) =>
  group.length === 1
    ? `${group[0] + 1}`
    : `${group[0] + 1}-${group[group.length - 1] + 1}`;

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

/* ------------------------------------------------------------------ */
/* Page thumbnail                                                      */
/* ------------------------------------------------------------------ */

function PageThumb({
  index,
  selected,
  order,
  onToggle,
  getThumb,
}: {
  index: number;
  selected: boolean;
  order: number | null; // position in the output (1-based) when selected
  onToggle: (index: number) => void;
  getThumb: (index: number) => Promise<string>;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  // Only draw the thumbnail once it scrolls into view.
  useEffect(() => {
    const el = ref.current;
    if (!el || src) return;

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        observer.disconnect();
        getThumb(index)
          .then((url) => {
            if (!cancelled) setSrc(url);
          })
          .catch(() => {});
      },
      { rootMargin: "150px" }
    );

    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [getThumb, index, src]);

  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={selected}
      aria-label={`Page ${index + 1}`}
      onClick={() => onToggle(index)}
      className={`relative aspect-[3/4] overflow-hidden rounded-lg border bg-surface transition ${
        selected
          ? "border-primary ring-2 ring-primary/40"
          : "border-border hover:border-primary/60"
      }`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-full w-full object-contain"
        />
      ) : (
        <div className="h-full w-full animate-pulse bg-border/40" />
      )}

      {selected && (
        <span className="absolute right-1.5 top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground shadow-sm">
          {order ?? <Check size={12} strokeWidth={3} />}
        </span>
      )}

      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent pb-1 pt-4 text-center text-[11px] font-semibold text-white">
        {index + 1}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Full-screen page picker for phones                                  */
/* ------------------------------------------------------------------ */

function PageSheet({
  pageCount,
  selectedPages,
  chips,
  onChip,
  onToggle,
  onClose,
  getThumb,
}: {
  pageCount: number;
  selectedPages: number[];
  chips: { label: string; pages: number[] }[];
  onChip: (pages: number[]) => void;
  onToggle: (index: number) => void;
  onClose: () => void;
  getThumb: (index: number) => Promise<string>;
}) {
  // Lock the page behind the sheet and let Escape close it.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select pages"
      className="fixed inset-0 z-50 flex flex-col bg-background"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Select pages</h2>
          <p className="text-xs text-muted" aria-live="polite">
            {selectedPages.length} of {plural(pageCount, "page")} selected
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="shrink-0 touch-manipulation rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Done
        </button>
      </div>

      <div className="flex gap-2 overflow-x-auto border-b border-border px-4 py-2.5 [scrollbar-width:none]">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => onChip(chip.pages)}
            className="shrink-0 touch-manipulation whitespace-nowrap rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium"
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="grid flex-1 grid-cols-3 content-start gap-3 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {Array.from({ length: pageCount }, (_, index) => {
          const position = selectedPages.indexOf(index);
          return (
            <PageThumb
              key={index}
              index={index}
              selected={position >= 0}
              order={position >= 0 ? position + 1 : null}
              onToggle={onToggle}
              getThumb={getThumb}
            />
          );
        })}
      </div>
    </div>,
    document.body
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function SplitPDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [fileVersion, setFileVersion] = useState(0);

  const [splitMode, setSplitMode] = useState<SplitMode>("extract");
  const [pageRanges, setPageRanges] = useState("");
  const [everyN, setEveryN] = useState("2");

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultInfo, setResultInfo] = useState("");
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const isPhone = useMediaQuery("(max-width: 639px)");

  /* ---------- live validation ---------- */

  const parsedPages = useMemo(
    () => parsePages(pageRanges, pageCount),
    [pageRanges, pageCount]
  );

  const everyNumber = Number(everyN);
  const everyValid =
    Number.isInteger(everyNumber) && everyNumber >= 1 && everyNumber < pageCount;
  const everyGroups = useMemo(
    () => (everyValid ? chunkPages(pageCount, everyNumber) : []),
    [everyValid, pageCount, everyNumber]
  );

  const canSplit =
    !isProcessing &&
    (splitMode === "extract"
      ? !parsedPages.empty && !parsedPages.error
      : splitMode === "all"
      ? pageCount > 1
      : pageCount > 1 && everyValid);

  /* ---------- thumbnails ---------- */

  const thumbDoc = useRef<{
    file: File;
    promise: Promise<PDFDocumentProxy>;
  } | null>(null);
  const thumbCache = useRef(new Map<number, string>());
  const [firstThumb, setFirstThumb] = useState<string | null>(null);

  const getThumbDoc = useCallback(() => {
    if (!pdfFile) return Promise.reject(new Error("No file"));
    if (thumbDoc.current?.file === pdfFile) return thumbDoc.current.promise;

    const promise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();
      const data = new Uint8Array(await pdfFile.arrayBuffer());
      return pdfjs.getDocument({ data }).promise;
    })();

    thumbDoc.current = { file: pdfFile, promise };
    return promise;
  }, [pdfFile]);

  const getThumb = useCallback(
    async (index: number) => {
      const cached = thumbCache.current.get(index);
      if (cached) return cached;

      const doc = await getThumbDoc();
      const page = await doc.getPage(index + 1);

      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 180 / base.width });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No canvas");

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
      const params = {
        canvas,
        canvasContext: ctx,
        viewport,
      } as unknown as Parameters<typeof page.render>[0];
      await page.render(params).promise;
      page.cleanup();

      const url = canvas.toDataURL("image/jpeg", 0.72);
      thumbCache.current.set(index, url);
      return url;
    },
    [getThumbDoc]
  );

  // Free the thumbnail document when the file changes or the page closes.
  useEffect(() => {
    const cache = thumbCache.current;
    return () => {
      cache.clear();
      const entry = thumbDoc.current;
      thumbDoc.current = null;
      entry?.promise.then((doc) => doc.loadingTask.destroy()).catch(() => {});
    };
  }, [pdfFile]);

  // Picture of page 1 for the file card.
  useEffect(() => {
    setFirstThumb(null);
    if (!pdfFile) return;

    let cancelled = false;
    getThumb(0)
      .then((url) => {
        if (!cancelled) setFirstThumb(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdfFile, getThumb]);

  /* ---------- scroll hint ---------- */

  const scrollRef = useRef<HTMLElement | null>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollHint = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 12);
  }, []);

  const scrollDown = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ top: el.clientHeight * 0.7, behavior: "smooth" });
  };

  useEffect(() => {
    const frame = requestAnimationFrame(updateScrollHint);
    window.addEventListener("resize", updateScrollHint);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateScrollHint);
    };
  }, [updateScrollHint, pdfFile, splitMode, error, resultBlob]);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = resultBlob ? "210px" : "104px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, pdfFile, resultBlob]);

  // Any change to the settings makes the previous result out of date.
  useEffect(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
  }, [splitMode, pageRanges, everyN]);

  /* ---------- actions ---------- */

  const addFile = async (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find(isPdf);

    if (!file) {
      setError("Please select a valid PDF file.");
      return;
    }

    try {
      const pdf = await PDFDocument.load(await file.arrayBuffer());

      setPdfFile(file);
      setPageCount(pdf.getPageCount());
      setFileVersion((v) => v + 1);
      setPageRanges("");
      setResultBlob(null);
      setError("");
    } catch {
      setError(
        "Unable to read this PDF. It may be password-protected or damaged."
      );
    }
  };

  const removeFile = () => {
    setSheetOpen(false);
    setPdfFile(null);
    setPageCount(0);
    setPageRanges("");
    setResultBlob(null);
    setError("");
  };

  const setPageSelection = (pages: number[]) =>
    setPageRanges(formatPages(pages));

  const togglePage = (index: number) => {
    const current = parsedPages.pages;
    setPageSelection(
      current.includes(index)
        ? current.filter((p) => p !== index)
        : [...current, index]
    );
  };

  const allPages = Array.from({ length: pageCount }, (_, i) => i);
  const quickSelects: { label: string; pages: number[] }[] = [
    { label: "Odd pages", pages: allPages.filter((i) => i % 2 === 0) },
    { label: "Even pages", pages: allPages.filter((i) => i % 2 === 1) },
    { label: "First page", pages: allPages.slice(0, 1) },
    { label: "Last page", pages: allPages.slice(-1) },
    { label: "All except first", pages: allPages.slice(1) },
    { label: "Clear", pages: [] },
  ];

  const handleSplit = async () => {
    if (!pdfFile || !canSplit) return;

    setError("");
    setResultBlob(null);
    setIsProcessing(true);

    try {
      const sourcePdf = await PDFDocument.load(await pdfFile.arrayBuffer());
      const total = sourcePdf.getPageCount();
      const baseName = pdfFile.name.replace(/\.pdf$/i, "");

      if (splitMode === "extract") {
        const parsed = parsePages(pageRanges, total);
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.pages.length === 0) {
          throw new Error("Please choose at least one page to extract.");
        }

        const outputPdf = await PDFDocument.create();
        const copied = await outputPdf.copyPages(sourcePdf, parsed.pages);
        copied.forEach((page) => outputPdf.addPage(page));

        const bytes = await outputPdf.save();
        const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });

        setResultInfo(
          `${plural(parsed.pages.length, "page")} · ${formatSize(blob.size)}`
        );
        setResultBlob(blob);
      } else {
        const groups =
          splitMode === "all"
            ? Array.from({ length: total }, (_, i) => [i])
            : chunkPages(total, everyNumber);

        const pad = String(groups.length).length;
        const zip = new JSZip();

        for (let g = 0; g < groups.length; g++) {
          setProgress(`Creating file ${g + 1} of ${groups.length}...`);
          await nextTick();

          const outputPdf = await PDFDocument.create();
          const copied = await outputPdf.copyPages(sourcePdf, groups[g]);
          copied.forEach((page) => outputPdf.addPage(page));

          const number = String(g + 1).padStart(pad, "0");
          const name =
            splitMode === "all"
              ? `${baseName}_page-${number}.pdf`
              : `${baseName}_part-${number}_pages-${rangeLabel(groups[g])}.pdf`;

          zip.file(name, await outputPdf.save());
        }

        setProgress("Creating ZIP...");
        await nextTick();

        const zipBlob = await zip.generateAsync({
          type: "blob",
          compression: "DEFLATE",
        });

        setResultInfo(
          `${plural(groups.length, "PDF file")} · ${formatSize(zipBlob.size)} ZIP`
        );
        setResultBlob(zipBlob);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while splitting the PDF."
      );
    } finally {
      setIsProcessing(false);
      setProgress("");
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;

    const downloadUrl = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");
    const baseName = pdfFile.name.replace(/\.pdf$/i, "");

    link.href = downloadUrl;
    link.download =
      splitMode === "extract"
        ? `${baseName}-split.pdf`
        : splitMode === "all"
        ? `${baseName}-split-pages.zip`
        : `${baseName}-split-parts.zip`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const splitLabel = isProcessing
    ? progress || "Splitting PDF..."
    : splitMode === "extract"
    ? parsedPages.pages.length > 0 && !parsedPages.error
      ? `Extract ${plural(parsedPages.pages.length, "page")}`
      : "Extract pages"
    : splitMode === "all"
    ? pageCount > 1
      ? `Split into ${plural(pageCount, "PDF")}`
      : "Split PDF"
    : everyValid
    ? `Split into ${plural(everyGroups.length, "part")}`
    : "Split PDF";

  const actions = resultBlob ? (
                  <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <Check size={12} strokeWidth={3} />
                      </span>
                      {splitMode === "extract" ? "Your PDF is ready!" : "Your files are ready!"}
                    </p>
                    <p className="mt-1 text-xs text-muted">{resultInfo}</p>

                    <div className="mt-3 flex gap-3 sm:mt-4">
                      {splitMode === "extract" && (
                        <button
                          type="button"
                          onClick={() => setIsPreviewOpen(true)}
                          className="flex flex-1 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 py-3.5 text-sm font-medium sm:px-5 sm:py-4 text-foreground transition-colors hover:bg-surface-secondary"
                        >
                          <Eye size={18} />
                          Preview PDF
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleDownload}
                        className="flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-4 py-3.5 text-sm font-medium sm:px-5 sm:py-4 text-primary-foreground transition-colors hover:bg-primary-hover"
                      >
                        <Download size={18} />
                        {splitMode === "extract"
                          ? "Download PDF"
                          : "Download ZIP"}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={removeFile}
                      className="mx-auto mt-3 flex items-center gap-1.5 py-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
                    >
                      <RotateCcw size={13} />
                      Split another file
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleSplit}
                    disabled={!canSplit}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Scissors size={17} />
                    {splitLabel}
                  </button>
                );

  const modes: {
    id: SplitMode;
    title: string;
    short: string;
    text: string;
    icon: typeof Scissors;
  }[] = [
    { id: "extract", title: "Extract pages", short: "Extract", text: "Pick the pages you want in a new PDF", icon: Scissors },
    { id: "all", title: "Split all pages", short: "All pages", text: "One PDF for every page, in a ZIP", icon: Layers },
    { id: "every", title: "Every N pages", short: "Every N", text: "Equal-sized parts, in a ZIP", icon: Files },
  ];

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Organize PDF"
        title="Split PDF files"
        description="Extract specific pages or split your PDF into separate documents. Everything happens securely in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to split."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <div className="relative flex h-full min-h-0 flex-1 flex-col">
              <section
                ref={scrollRef}
                onScroll={updateScrollHint}
                className="flex h-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:gap-6 sm:p-6"
              >
                {/* file card */}
                <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface-secondary p-3">
                  <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface">
                    {firstThumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={firstThumb}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <FileText size={20} className="text-muted" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words text-sm font-medium sm:truncate sm:line-clamp-none">
                      {pdfFile.name}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {plural(pageCount, "page")} · {formatSize(pdfFile.size)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={removeFile}
                    disabled={isProcessing}
                    aria-label="Remove PDF"
                    className="touch-manipulation rounded-lg p-2.5 text-muted transition-colors hover:bg-surface-hover hover:text-red-500 disabled:opacity-50 sm:p-2"
                  >
                    <X size={17} />
                  </button>
                </div>

                {/* mode */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Choose how to split</h3>

                  <div className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-secondary p-1 sm:hidden">
                    {modes.map((mode) => {
                      const Icon = mode.icon;
                      const active = splitMode === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => {
                            setSplitMode(mode.id);
                            setError("");
                          }}
                          aria-pressed={active}
                          className={`flex touch-manipulation flex-col items-center gap-1 rounded-xl px-1 py-2.5 text-xs font-semibold transition-colors ${
                            active
                              ? "bg-surface text-foreground shadow-sm ring-1 ring-primary/40"
                              : "text-muted"
                          }`}
                        >
                          <Icon size={18} className={active ? "text-primary" : ""} />
                          {mode.short}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted sm:hidden">
                    {modes.find((mode) => mode.id === splitMode)?.text}
                  </p>

                  <div className="hidden gap-3 sm:grid sm:grid-cols-3">
                    {modes.map((mode) => {
                      const Icon = mode.icon;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => {
                            setSplitMode(mode.id);
                            setError("");
                          }}
                          className={`rounded-xl border p-4 text-left transition-colors ${
                            splitMode === mode.id
                              ? "border-primary bg-primary/10"
                              : "border-border bg-background hover:bg-surface-secondary"
                          }`}
                        >
                          <Icon size={20} className="mb-3" />
                          <p className="text-sm font-semibold">{mode.title}</p>
                          <p className="mt-1 text-xs text-muted">{mode.text}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* extract */}
                {splitMode === "extract" && (
                  <div key="extract" className="space-y-3">
                    <label htmlFor="page-ranges" className="block text-sm font-medium">
                      Pages to extract
                    </label>

                    <div
                      className={`flex gap-2 ${
                        isPhone
                          ? "-mx-4 overflow-x-auto px-4 pb-1 [scrollbar-width:none]"
                          : "flex-wrap"
                      }`}
                    >
                      {quickSelects.map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => setPageSelection(item.pages)}
                          className="shrink-0 touch-manipulation whitespace-nowrap rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground transition hover:border-primary hover:bg-primary/10 sm:px-3 sm:py-1.5"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>

                    <input
                      id="page-ranges"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      value={pageRanges}
                      onChange={(event) => {
                        setPageRanges(event.target.value);
                        setError("");
                      }}
                      placeholder={`Example: 1-3, 5, 8-10 (this PDF has ${plural(
                        pageCount,
                        "page"
                      )})`}
                      className={`w-full rounded-xl border bg-background px-4 py-3 text-base outline-none transition sm:text-sm ${
                        parsedPages.error
                          ? "border-red-500/60 focus:border-red-500"
                          : "border-border focus:border-primary"
                      }`}
                    />

                    <p
                      className={`text-xs ${
                        parsedPages.error ? "text-red-600" : "text-muted"
                      }`}
                      aria-live="polite"
                    >
                      {parsedPages.error
                        ? parsedPages.error
                        : parsedPages.empty
                        ? "Type page numbers or ranges, or click pages below."
                        : `${parsedPages.pages.length} of ${plural(
                            pageCount,
                            "page"
                          )} selected. They will be combined into one new PDF in this order.`}
                    </p>

                    {isPhone ? (
                      <button
                        type="button"
                        onClick={() => setSheetOpen(true)}
                        className="flex w-full touch-manipulation items-center justify-between gap-3 rounded-xl border border-border bg-surface-secondary px-4 py-3.5 text-left"
                      >
                        <span className="flex items-center gap-3">
                          <LayoutGrid size={20} className="text-primary" />
                          <span>
                            <span className="block text-sm font-semibold">
                              Choose pages visually
                            </span>
                            <span className="block text-xs text-muted">
                              {parsedPages.pages.length > 0 && !parsedPages.error
                                ? `${parsedPages.pages.length} of ${plural(pageCount, "page")} selected`
                                : "Tap the pages you want"}
                            </span>
                          </span>
                        </span>
                        <ChevronRight size={18} className="shrink-0 text-muted" />
                      </button>
                    ) : (
                    <div
                      key={fileVersion}
                      className="grid max-h-64 grid-cols-3 gap-2.5 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-surface-secondary p-2.5 sm:max-h-80 sm:grid-cols-4 sm:gap-3 sm:p-3 lg:grid-cols-5"
                    >
                      {allPages.map((index) => {
                        const position = parsedPages.pages.indexOf(index);
                        return (
                          <PageThumb
                            key={index}
                            index={index}
                            selected={position >= 0}
                            order={position >= 0 ? position + 1 : null}
                            onToggle={togglePage}
                            getThumb={getThumb}
                          />
                        );
                      })}
                    </div>
                    )}
                  </div>
                )}

                {/* all pages */}
                {splitMode === "all" && (
                  <div
                    key="all"
                    className="rounded-xl bg-surface-secondary p-4 text-sm"
                  >
                    {pageCount > 1 ? (
                      <p className="text-muted">
                        This will create{" "}
                        <span className="font-semibold text-foreground">
                          {plural(pageCount, "separate PDF file")}
                        </span>
                        , one for each page, packed into a ZIP.
                      </p>
                    ) : (
                      <p className="text-muted">
                        This PDF has only one page, so there is nothing to
                        split. Use Extract pages instead.
                      </p>
                    )}
                  </div>
                )}

                {/* every N */}
                {splitMode === "every" && (
                  <div key="every" className="space-y-3">
                    <label
                      htmlFor="every-n"
                      className="block text-sm font-medium"
                    >
                      Pages per file
                    </label>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id="every-n"
                        type="number"
                        min={1}
                        max={Math.max(pageCount - 1, 1)}
                        inputMode="numeric"
                        value={everyN}
                        onChange={(event) => {
                          setEveryN(event.target.value);
                          setError("");
                        }}
                        className={`w-28 rounded-xl border bg-background px-4 py-3 text-base outline-none transition sm:text-sm ${
                          everyN && !everyValid
                            ? "border-red-500/60 focus:border-red-500"
                            : "border-border focus:border-primary"
                        }`}
                      />

                      {[2, 3, 5, 10]
                        .filter((n) => n < pageCount)
                        .map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => setEveryN(String(n))}
                            className={`touch-manipulation rounded-full border px-3.5 py-2 text-xs font-medium transition sm:px-3 sm:py-1.5 ${
                              everyNumber === n
                                ? "border-primary bg-primary/10"
                                : "border-border bg-surface hover:border-primary hover:bg-primary/10"
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                    </div>

                    <p
                      className={`text-xs ${
                        everyN && !everyValid ? "text-red-600" : "text-muted"
                      }`}
                      aria-live="polite"
                    >
                      {pageCount < 2
                        ? "This PDF has only one page, so there is nothing to split."
                        : everyN && !everyValid
                        ? `Enter a whole number from 1 to ${pageCount - 1}.`
                        : everyValid
                        ? `Creates ${plural(everyGroups.length, "file")}.`
                        : "Enter how many pages each file should have."}
                    </p>

                    {everyValid && everyGroups.length > 0 && (
                      <div className="flex flex-wrap gap-2 rounded-xl bg-surface-secondary p-3">
                        {everyGroups.slice(0, 8).map((group, i) => (
                          <span
                            key={i}
                            className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs"
                          >
                            <span className="text-muted">Part {i + 1}:</span>{" "}
                            <span className="font-medium">
                              {group.length === 1 ? "page" : "pages"}{" "}
                              {rangeLabel(group)}
                            </span>
                          </span>
                        ))}
                        {everyGroups.length > 8 && (
                          <span className="px-1 py-1 text-xs text-muted">
                            + {everyGroups.length - 8} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                    {error}
                  </div>
                )}

                {!isPhone && actions}
              </section>

              {isPhone &&
                createPortal(
                  <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
                    {actions}
                  </div>,
                  document.body
                )}

              {isPhone && sheetOpen && splitMode === "extract" && (
                <PageSheet
                  pageCount={pageCount}
                  selectedPages={parsedPages.pages}
                  chips={quickSelects}
                  onChip={setPageSelection}
                  onToggle={togglePage}
                  onClose={() => setSheetOpen(false)}
                  getThumb={getThumb}
                />
              )}

              {canScrollDown && !isPhone && (
                <div
                  className="pointer-events-none absolute inset-x-px bottom-px flex justify-center rounded-b-3xl px-6 pb-3 pt-12"
                  style={{
                    background:
                      "linear-gradient(to top, var(--color-surface, #fff) 35%, transparent)",
                  }}
                >
                  <button
                    type="button"
                    onClick={scrollDown}
                    className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-muted shadow-sm transition-colors hover:text-foreground"
                  >
                    Scroll for more options
                    <ChevronDown size={14} className="animate-bounce" />
                  </button>
                </div>
              )}
            </div>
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

      {isPreviewOpen && resultBlob && splitMode === "extract" && (
        <PdfPreview
          pdfBlob={resultBlob}
          onClose={() => setIsPreviewOpen(false)}
          onDownload={handleDownload}
        />
      )}
    </>
  );
}