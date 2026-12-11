"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PDFDocument,
  rgb,
  degrees,
  StandardFonts,
  type PDFPage,
} from "pdf-lib";
import {
  Stamp,
  X,
  ShieldCheck,
  Download,
  Eye,
  ChevronDown,
  Check,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";
import type { PDFDocumentProxy } from "pdfjs-dist";

type WatermarkType = "text" | "image";

/* ------------------------------------------------------------------ */
/* Placement                                                           */
/* ------------------------------------------------------------------ */

type WatermarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

const POSITION_GRID: { id: WatermarkPosition; label: string }[] = [
  { id: "top-left", label: "Top left" },
  { id: "top-center", label: "Top center" },
  { id: "top-right", label: "Top right" },
  { id: "middle-left", label: "Middle left" },
  { id: "center", label: "Center" },
  { id: "middle-right", label: "Middle right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom-center", label: "Bottom center" },
  { id: "bottom-right", label: "Bottom right" },
];

/**
 * pdf-lib rotates shapes around their bottom-left corner, and ignores a page's
 * own /Rotate setting. This works out where the bottom-left corner must go so
 * the watermark appears where the user chose, at the angle they chose, as the
 * page is displayed. It also shrinks the watermark if it would not fit.
 */
function placeWatermark(
  page: PDFPage,
  box: { width: number; height: number },
  position: WatermarkPosition,
  angle: number
) {
  const pageRot = (((page.getRotation().angle % 360) + 360) % 360) as
    | 0
    | 90
    | 180
    | 270;
  const { width: Wu, height: Hu } = page.getSize();
  const swap = pageRot === 90 || pageRot === 270;
  const Wv = swap ? Hu : Wu; // page as displayed
  const Hv = swap ? Wu : Hu;

  const margin = 36;
  const t = (angle * Math.PI) / 180;
  const bboxW = Math.abs(box.width * Math.cos(t)) + Math.abs(box.height * Math.sin(t));
  const bboxH = Math.abs(box.width * Math.sin(t)) + Math.abs(box.height * Math.cos(t));

  const fit = Math.min(
    1,
    (Wv - 2 * 18) / Math.max(bboxW, 1),
    (Hv - 2 * 18) / Math.max(bboxH, 1)
  );

  const w = box.width * fit;
  const h = box.height * fit;
  const hw = (bboxW * fit) / 2;
  const hh = (bboxH * fit) / 2;

  // centre of the rotated watermark, in displayed-page coordinates
  const col = position.endsWith("left") ? 0 : position.endsWith("right") ? 2 : 1;
  const row = position.startsWith("top") ? 0 : position.startsWith("bottom") ? 2 : 1;
  const vx = col === 0 ? margin + hw : col === 2 ? Wv - margin - hw : Wv / 2;
  const vy = row === 0 ? Hv - margin - hh : row === 2 ? margin + hh : Hv / 2;

  // displayed coordinates -> page (unrotated) coordinates
  let ux = vx;
  let uy = vy;
  if (pageRot === 90) [ux, uy] = [Wu - vy, vx];
  if (pageRot === 180) [ux, uy] = [Wu - vx, Hu - vy];
  if (pageRot === 270) [ux, uy] = [vy, Hu - vx];

  const alpha = angle + pageRot;
  const a = (alpha * Math.PI) / 180;

  return {
    fit,
    x: ux - ((w / 2) * Math.cos(a) - (h / 2) * Math.sin(a)),
    y: uy - ((w / 2) * Math.sin(a) + (h / 2) * Math.cos(a)),
    rotate: degrees(alpha),
    width: w,
    height: h,
  };
}

/* ------------------------------------------------------------------ */
/* Page selection helpers                                              */
/* ------------------------------------------------------------------ */

interface ParsedPages {
  pages: number[]; // zero-based, sorted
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

  return {
    pages: Array.from(pages).sort((a, b) => a - b),
    error,
    empty: false,
  };
}

/** [0,1,2,4,6,7] -> "1-3, 5, 7-8" */
function formatPages(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];

  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(
      j > i ? `${sorted[i] + 1}-${sorted[j] + 1}` : `${sorted[i] + 1}`
    );
    i = j + 1;
  }

  return parts.join(", ");
}

/* ------------------------------------------------------------------ */
/* Page thumbnail                                                      */
/* ------------------------------------------------------------------ */

function PageThumb({
  index,
  selected,
  onToggle,
  getThumb,
}: {
  index: number;
  selected: boolean;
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
      className={`group relative aspect-[3/4] overflow-hidden rounded-lg border bg-surface transition ${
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
        <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <Check size={12} strokeWidth={3} />
        </span>
      )}

      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent pb-1 pt-4 text-center text-[11px] font-semibold text-white">
        {index + 1}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function WatermarkPDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);

  const [watermarkType, setWatermarkType] =
    useState<WatermarkType>("text");
  const [watermarkText, setWatermarkText] = useState("CONFIDENTIAL");
  const [watermarkImage, setWatermarkImage] = useState<File | null>(null);

  const [opacity, setOpacity] = useState(0.25);
  const [fontSize, setFontSize] = useState(48);
  const [imageSize, setImageSize] = useState(35); // % of the page
  const [rotation, setRotation] = useState(-45);
  const [position, setPosition] =
    useState<WatermarkPosition>("center");

  const [applyTo, setApplyTo] = useState<"all" | "selected">("all");
  const [selectedPages, setSelectedPages] = useState("");

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  // "Scroll for more" hint for the settings panel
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
  }, [
    updateScrollHint,
    pdfFile,
    watermarkType,
    applyTo,
    error,
    resultBlob,
  ]);

  const parsedPages = useMemo(
    () => parsePages(selectedPages, pageCount),
    [selectedPages, pageCount]
  );

  const [fileVersion, setFileVersion] = useState(0);
  const thumbDoc = useRef<{
    file: File;
    promise: Promise<PDFDocumentProxy>;
  } | null>(null);
  const thumbCache = useRef(new Map<number, string>());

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

  const setPageSelection = (pages: number[]) =>
    setSelectedPages(formatPages(pages));

  const togglePage = (index: number) => {
    const current = new Set(parsedPages.pages);
    if (current.has(index)) current.delete(index);
    else current.add(index);
    setPageSelection(Array.from(current));
  };

  const allPages = Array.from({ length: pageCount }, (_, i) => i);
  const quickSelects: { label: string; pages: number[] }[] = [
    { label: "All", pages: allPages },
    { label: "Odd pages", pages: allPages.filter((i) => i % 2 === 0) },
    { label: "Even pages", pages: allPages.filter((i) => i % 2 === 1) },
    { label: "First page", pages: allPages.slice(0, 1) },
    { label: "Last page", pages: allPages.slice(-1) },
    { label: "All except first", pages: allPages.slice(1) },
    { label: "Clear", pages: [] },
  ];

  // Any change to the settings makes the previous result out of date.
  useEffect(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
  }, [
    watermarkType,
    watermarkText,
    watermarkImage,
    opacity,
    fontSize,
    imageSize,
    rotation,
    position,
    applyTo,
    selectedPages,
  ]);

  const addPdf = async (files: FileList) => {
    const file = Array.from(files).find(
      (item) =>
        item.type === "application/pdf" ||
        item.name.toLowerCase().endsWith(".pdf")
    );

    if (!file) {
      setError("Please select a valid PDF file.");
      return;
    }

    try {
      const pdf = await PDFDocument.load(await file.arrayBuffer());

      setPdfFile(file);
      setPageCount(pdf.getPageCount());
      setSelectedPages("");
      setFileVersion((v) => v + 1);
      setResultBlob(null);
      setError("");
    } catch {
      setError("Unable to read this PDF. Please select a valid PDF file.");
    }
  };

  const generateWatermarkedPDF = async () => {
    if (!pdfFile) {
      setError("Please select a PDF file.");
      return;
    }

    const text = watermarkText.trim();

    if (watermarkType === "text" && !text) {
      setError("Please enter watermark text.");
      return;
    }

    if (watermarkType === "image" && !watermarkImage) {
      setError("Please select a watermark image.");
      return;
    }

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const pdfDoc = await PDFDocument.load(await pdfFile.arrayBuffer());
      const pages = pdfDoc.getPages();

      let targetPages = pages.map((_, index) => index);

      if (applyTo === "selected") {
        const parsed = parsePages(selectedPages, pages.length);
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.pages.length === 0) {
          throw new Error("Please select at least one page.");
        }
        targetPages = parsed.pages;
      }

      let embeddedImage: Awaited<
        ReturnType<typeof pdfDoc.embedPng>
      > | null = null;

      let embeddedFont: Awaited<
        ReturnType<typeof pdfDoc.embedFont>
      > | null = null;

      if (watermarkType === "image" && watermarkImage) {
        const imageBytes = await watermarkImage.arrayBuffer();
        const name = watermarkImage.name.toLowerCase();

        if (watermarkImage.type === "image/png" || name.endsWith(".png")) {
          embeddedImage = await pdfDoc.embedPng(imageBytes);
        } else if (
          watermarkImage.type === "image/jpeg" ||
          name.endsWith(".jpg") ||
          name.endsWith(".jpeg")
        ) {
          embeddedImage = await pdfDoc.embedJpg(imageBytes);
        } else {
          throw new Error("Please use a PNG or JPG image.");
        }
      }

      if (watermarkType === "text") {
        embeddedFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      }

      for (const pageIndex of targetPages) {
        const page = pages[pageIndex];

        if (watermarkType === "text" && embeddedFont) {
          const box = {
            width: embeddedFont.widthOfTextAtSize(text, fontSize),
            height: embeddedFont.heightAtSize(fontSize, {
              descender: false,
            }),
          };

          const placed = placeWatermark(page, box, position, rotation);

          page.drawText(text, {
            x: placed.x,
            y: placed.y,
            size: fontSize * placed.fit,
            font: embeddedFont,
            color: rgb(0.45, 0.45, 0.45),
            opacity,
            rotate: placed.rotate,
          });
        }

        if (watermarkType === "image" && embeddedImage) {
          // size is relative to the page as it is displayed
          const rotated = page.getRotation().angle % 180 !== 0;
          const { width: pw, height: ph } = page.getSize();
          const viewW = rotated ? ph : pw;
          const viewH = rotated ? pw : ph;

          const scale = Math.min(
            (viewW * imageSize) / 100 / embeddedImage.width,
            (viewH * imageSize) / 100 / embeddedImage.height
          );

          const box = {
            width: embeddedImage.width * scale,
            height: embeddedImage.height * scale,
          };

          const placed = placeWatermark(page, box, position, rotation);

          page.drawImage(embeddedImage, {
            x: placed.x,
            y: placed.y,
            width: placed.width,
            height: placed.height,
            opacity,
            rotate: placed.rotate,
          });
        }
      }

      const outputBytes = await pdfDoc.save();

      const outputBuffer = new ArrayBuffer(outputBytes.byteLength);
      new Uint8Array(outputBuffer).set(outputBytes);

      setResultBlob(new Blob([outputBuffer], { type: "application/pdf" }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";

      setError(
        /cannot encode|WinAnsi/i.test(message)
          ? "This text has characters the watermark font can't draw (for example ₹ or non-Latin scripts). Use letters, numbers and common symbols, or an image watermark."
          : message ||
              "Unable to watermark this PDF. Please try another file."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob) return;

    const baseName =
      pdfFile?.name.replace(/\.pdf$/i, "") || "document";

    const downloadUrl = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = `${baseName}-watermarked.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const removeFile = () => {
    setPdfFile(null);
    setPageCount(0);
    setSelectedPages("");
    setResultBlob(null);
    setError("");
  };

  return (
    <>
      <SiteHeader />

      <div className="[&>main>div>div>header]:mb-6">
        <ToolWorkspace
          category="Edit PDF"
          title="Watermark PDF"
          description="Add text or image watermarks to your PDF documents."
          hasFiles={Boolean(pdfFile)}
          uploadPanel={
            <FileDropzone
              accept=".pdf,application/pdf"
              multiple={false}
              title="Drop your PDF file here"
              description="Select one PDF document to watermark."
              buttonLabel="Choose PDF file"
              helperText="Your file stays on your device."
              onFilesSelected={addPdf}
            />
          }
          filesPanel={
            <div className="relative flex h-full min-h-0 flex-1 flex-col">
            <section
              ref={scrollRef}
              onScroll={updateScrollHint}
              className="flex h-full min-h-0 flex-1 flex-col gap-6 overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6"
            >
              {/* Selected PDF */}
              <div className="flex items-center justify-between rounded-2xl border border-border bg-surface-secondary p-4">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {pdfFile?.name}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {pageCount} {pageCount === 1 ? "page" : "pages"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  disabled={isProcessing}
                  className="rounded-lg p-2 text-muted transition hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
                  aria-label="Remove PDF"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Watermark type */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-foreground">
                  Watermark type
                </h3>

                <div className="grid grid-cols-2 gap-3">
                  {(["text", "image"] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setWatermarkType(type)}
                      className={`rounded-xl border p-3 text-sm font-medium transition ${
                        watermarkType === type
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-surface text-muted"
                      }`}
                    >
                      {type === "text" ? "Text watermark" : "Image watermark"}
                    </button>
                  ))}
                </div>
              </div>

              {/* Text or image input */}
              {watermarkType === "text" ? (
                <div key="text-watermark" className="space-y-2">
                  <label className="text-sm font-medium text-foreground">
                    Watermark text
                  </label>
                  <input
                    type="text"
                    value={watermarkText}
                    onChange={(event) => setWatermarkText(event.target.value)}
                    placeholder="Enter watermark text"
                    maxLength={80}
                    className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm text-foreground outline-none transition focus:border-primary"
                  />
                </div>
              ) : (
                <div key="image-watermark" className="space-y-2">
                  <label className="text-sm font-medium text-foreground">
                    Watermark image
                  </label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={(event) =>
                      setWatermarkImage(event.target.files?.[0] ?? null)
                    }
                    className="w-full rounded-xl border border-border bg-surface p-3 text-sm text-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"
                  />
                  <p className="text-xs text-muted">
                    Supported formats: PNG and JPG.
                  </p>
                </div>
              )}

              {/* Opacity */}
              <div className="space-y-2">
                <div className="flex justify-between">
                  <label className="text-sm font-medium text-foreground">
                    Opacity
                  </label>
                  <span className="text-sm text-muted">
                    {Math.round(opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.05"
                  max="1"
                  step="0.05"
                  value={opacity}
                  onChange={(event) => setOpacity(Number(event.target.value))}
                  className="w-full accent-[var(--color-primary)]"
                />
              </div>

              {/* Size */}
              {watermarkType === "text" ? (
                <div key="font-size" className="space-y-2">
                  <div className="flex justify-between">
                    <label className="text-sm font-medium text-foreground">
                      Font size
                    </label>
                    <span className="text-sm text-muted">{fontSize}</span>
                  </div>
                  <input
                    type="range"
                    min="12"
                    max="100"
                    step="2"
                    value={fontSize}
                    onChange={(event) =>
                      setFontSize(Number(event.target.value))
                    }
                    className="w-full accent-[var(--color-primary)]"
                  />
                </div>
              ) : (
                <div key="image-size" className="space-y-2">
                  <div className="flex justify-between">
                    <label className="text-sm font-medium text-foreground">
                      Image size
                    </label>
                    <span className="text-sm text-muted">{imageSize}%</span>
                  </div>
                  <input
                    type="range"
                    min="10"
                    max="90"
                    step="5"
                    value={imageSize}
                    onChange={(event) =>
                      setImageSize(Number(event.target.value))
                    }
                    className="w-full accent-[var(--color-primary)]"
                  />
                </div>
              )}

              {/* Orientation */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-foreground">
                  Layout
                </h3>

                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      { label: "Diagonal", angle: -45 },
                      { label: "Horizontal", angle: 0 },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => setRotation(option.angle)}
                      className={`rounded-xl border p-3 text-sm font-medium transition ${
                        rotation === option.angle
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-surface text-muted"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Rotation */}
              <div className="space-y-2">
                <div className="flex justify-between">
                  <label className="text-sm font-medium text-foreground">
                    Custom angle
                  </label>
                  <span className="text-sm text-muted">{rotation}°</span>
                </div>
                <input
                  type="range"
                  min="-90"
                  max="90"
                  step="5"
                  value={rotation}
                  onChange={(event) => setRotation(Number(event.target.value))}
                  className="w-full accent-[var(--color-primary)]"
                />
              </div>

              {/* Position */}
              <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-sm font-semibold text-foreground">
                    Position
                  </h3>
                  <span className="text-sm text-muted">
                    {POSITION_GRID.find((p) => p.id === position)?.label}
                  </span>
                </div>

                <div className="flex items-center gap-5 rounded-2xl border border-border bg-surface-secondary p-4">
                  {/* mini page */}
                  <div
                    role="radiogroup"
                    aria-label="Watermark position"
                    className="grid aspect-[3/4] w-28 shrink-0 grid-cols-3 grid-rows-3 gap-1.5 rounded-lg border border-border bg-surface p-2 shadow-sm"
                  >
                    {POSITION_GRID.map((option) => {
                      const selected = position === option.id;

                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          aria-label={option.label}
                          title={option.label}
                          onClick={() => setPosition(option.id)}
                          className={`flex items-center justify-center rounded-md transition ${
                            selected
                              ? "bg-primary"
                              : "bg-border/60 hover:bg-primary/40"
                          }`}
                        >
                          {selected && (
                            <span
                              className="block h-1 w-5 rounded-full bg-primary-foreground"
                              style={{ transform: `rotate(${-rotation}deg)` }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-xs leading-relaxed text-muted">
                    Click a square to choose where the watermark goes on the
                    page. The small bar shows the current angle.
                  </p>
                </div>
              </div>

              {/* Page selection */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-foreground">
                  Apply watermark to
                </h3>

                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="radio"
                      name="applyTo"
                      checked={applyTo === "all"}
                      onChange={() => setApplyTo("all")}
                      className="accent-[var(--color-primary)]"
                    />
                    All pages
                  </label>

                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="radio"
                      name="applyTo"
                      checked={applyTo === "selected"}
                      onChange={() => setApplyTo("selected")}
                      className="accent-[var(--color-primary)]"
                    />
                    Selected pages
                  </label>
                </div>

                {applyTo === "selected" && (
                  <div className="space-y-3">
                    {/* quick select */}
                    <div className="flex flex-wrap gap-2">
                      {quickSelects.map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => setPageSelection(item.pages)}
                          className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition hover:border-primary hover:bg-primary/10"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={selectedPages}
                      onChange={(event) =>
                        setSelectedPages(event.target.value)
                      }
                      placeholder={`Example: 1, 3, 5-8 (this PDF has ${pageCount} ${
                        pageCount === 1 ? "page" : "pages"
                      })`}
                      className={`w-full rounded-xl border bg-surface px-4 py-3 text-sm text-foreground outline-none ${
                        parsedPages.error
                          ? "border-red-500/60 focus:border-red-500"
                          : "border-border focus:border-primary"
                      }`}
                    />

                    {/* live status */}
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
                        : `${parsedPages.pages.length} of ${pageCount} ${
                            pageCount === 1 ? "page" : "pages"
                          } selected`}
                    </p>

                    {/* thumbnail picker */}
                    <div
                      key={fileVersion}
                      className="grid max-h-72 grid-cols-3 gap-3 overflow-y-auto rounded-2xl border border-border bg-surface-secondary p-3 sm:grid-cols-4"
                    >
                      {allPages.map((index) => (
                        <PageThumb
                          key={index}
                          index={index}
                          selected={parsedPages.pages.includes(index)}
                          onToggle={togglePage}
                          getThumb={getThumb}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <p className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                  {error}
                </p>
              )}

              {resultBlob ? (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsPreviewOpen(true)}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-border px-4 py-3 text-sm font-semibold transition-colors hover:bg-surface-secondary"
                  >
                    <Eye size={17} />
                    Preview PDF
                  </button>

                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    <Download size={17} />
                    Download PDF
                  </button>
                </div>
              
              ) : (
              <button
                type="button"
                onClick={generateWatermarkedPDF}
                disabled={
                  isProcessing ||
                  (applyTo === "selected" &&
                    (parsedPages.empty || Boolean(parsedPages.error)))
                }
                className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Stamp size={17} />
                {isProcessing ? "Applying watermark..." : "Add Watermark"}
              </button>
              )}
            </section>

            {canScrollDown && (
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
          }
          bottomAd={<AdSlot placement="tool" />}
          footer={
            <>
              <ShieldCheck size={15} />
              Files are processed securely in your browser.
            </>
          }
        />
      </div>

      {isPreviewOpen && resultBlob && (
        <PdfPreview
          pdfBlob={resultBlob}
          onClose={() => setIsPreviewOpen(false)}
          onDownload={handleDownload}
        />
      )}
    </>
  );
}