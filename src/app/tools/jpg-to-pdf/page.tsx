"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { PDFDocument } from "pdf-lib";
import {
  X,
  ShieldCheck,
  Download,
  Check,
  Loader2,
  Info,
  ChevronUp,
  ChevronDown,
  Eye,
  GripVertical,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

/* ------------------------------------------------------------------ */
/* Types and constants                                                 */
/* ------------------------------------------------------------------ */

interface ImageFile {
  id: string;
  file: File;
  previewUrl: string;
}

type PageSize = "a4" | "letter" | "image";
type Orientation = "auto" | "portrait" | "landscape";
type Margin = "none" | "small" | "large";

const PAGE_DIMENSIONS = {
  a4: [595.28, 841.89],
  letter: [612, 792],
} as const;

const MARGINS: Record<Margin, number> = { none: 0, small: 20, large: 40 };

const pageSizeOptions: { id: PageSize; name: string; description: string }[] = [
  { id: "a4", name: "A4", description: "Standard document" },
  { id: "letter", name: "Letter", description: "US standard" },
  { id: "image", name: "Original", description: "Match image size" },
];

const orientationOptions: { id: Orientation; name: string }[] = [
  { id: "auto", name: "Auto" },
  { id: "portrait", name: "Portrait" },
  { id: "landscape", name: "Landscape" },
];

const marginOptions: { id: Margin; name: string }[] = [
  { id: "none", name: "None" },
  { id: "small", name: "Small" },
  { id: "large", name: "Large" },
];

// "Reduce file size" scales photos down to this longest edge (in pixels).
const OPTIMIZE_MAX_EDGE = 2480;
// Browsers refuse canvases above roughly 16 million pixels.
const MAX_CANVAS_PIXELS = 16_000_000;
// PDF viewers struggle with pages larger than this many points.
const MAX_PAGE_POINTS = 14000;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const isImageFile = (file: File) =>
  /^image\/(jpe?g|png|webp)$/i.test(file.type) ||
  /\.(jpe?g|png|webp)$/i.test(file.name);

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

const makeId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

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

/** Reads the EXIF "orientation" of a JPEG (1 = upright, 6 = needs a turn…). */
function readJpegOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;

  let o = 2;
  while (o + 4 < b.length) {
    if (b[o] !== 0xff) return 1;
    const marker = b[o + 1];
    if (marker === 0xda) return 1; // start of image data, no EXIF found
    const length = (b[o + 2] << 8) | b[o + 3];

    const isExif =
      marker === 0xe1 &&
      b[o + 4] === 0x45 &&
      b[o + 5] === 0x78 &&
      b[o + 6] === 0x69 &&
      b[o + 7] === 0x66;

    if (isExif) {
      const t = o + 10; // start of the TIFF header
      const little = b[t] === 0x49;
      const u16 = (p: number) =>
        little ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1];
      const u32 = (p: number) =>
        (little
          ? b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)
          : (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;

      const ifd = t + u32(t + 4);
      if (ifd + 2 > b.length) return 1;

      const count = u16(ifd);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > b.length) break;
        if (u16(entry) === 0x0112) {
          const value = u16(entry + 8);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }

    o += 2 + length;
  }

  return 1;
}

interface PageLayout {
  pageW: number;
  pageH: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Works out the page size and where the image sits on it. */
function layoutPage(
  imgW: number,
  imgH: number,
  pageSize: PageSize,
  orientation: Orientation,
  margin: Margin
): PageLayout {
  const m = MARGINS[margin];

  if (pageSize === "image") {
    // Treat image pixels as 96 DPI, and keep the page within PDF limits.
    let scale = 0.75;
    const longest = Math.max(imgW, imgH) * scale;
    if (longest > MAX_PAGE_POINTS) scale *= MAX_PAGE_POINTS / longest;
    const w = imgW * scale;
    const h = imgH * scale;
    return { pageW: w + 2 * m, pageH: h + 2 * m, x: m, y: m, w, h };
  }

  const [baseW, baseH] = PAGE_DIMENSIONS[pageSize];
  const landscape =
    orientation === "landscape" || (orientation === "auto" && imgW > imgH);
  const pageW = landscape ? baseH : baseW;
  const pageH = landscape ? baseW : baseH;

  const scale = Math.min((pageW - 2 * m) / imgW, (pageH - 2 * m) / imgH);
  const w = imgW * scale;
  const h = imgH * scale;

  return { pageW, pageH, x: (pageW - w) / 2, y: (pageH - h) / 2, w, h };
}

/* ------------------------------------------------------------------ */
/* PDF creation                                                        */
/* ------------------------------------------------------------------ */

async function rasterize(
  file: File,
  maxEdge: number,
  mime: "image/jpeg" | "image/png"
): Promise<{ bytes: Uint8Array; scaled: boolean }> {
  // "from-image" applies the camera rotation (EXIF) while decoding.
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });

  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const fit = Math.sqrt(MAX_CANVAS_PIXELS / (bitmap.width * bitmap.height));
    const scale = Math.min(1, maxEdge / longest, fit);

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));

    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");

    if (mime === "image/jpeg") {
      context.fillStyle = "#ffffff"; // JPG has no transparency
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mime, 0.9)
    );
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error("Could not encode image");

    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      scaled: scale < 1,
    };
  } finally {
    bitmap.close();
  }
}

/** Gets the image into a form pdf-lib can embed: upright JPG or PNG. */
async function prepareImage(
  file: File,
  optimize: boolean
): Promise<{ kind: "jpg" | "png"; bytes: Uint8Array }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;

  if (isJpg) {
    const orientation = readJpegOrientation(bytes);
    if (orientation === 1 && !optimize) return { kind: "jpg", bytes };

    const result = await rasterize(
      file,
      optimize ? OPTIMIZE_MAX_EDGE : Infinity,
      "image/jpeg"
    );
    // Keep the untouched file when it was already upright and small enough.
    if (orientation === 1 && !result.scaled) return { kind: "jpg", bytes };
    return { kind: "jpg", bytes: result.bytes };
  }

  if (isPng) {
    if (!optimize) return { kind: "png", bytes };
    const result = await rasterize(file, OPTIMIZE_MAX_EDGE, "image/png");
    return result.scaled ? { kind: "png", bytes: result.bytes } : { kind: "png", bytes };
  }

  // WebP and anything else the browser can read becomes a JPG.
  const result = await rasterize(
    file,
    optimize ? OPTIMIZE_MAX_EDGE : Infinity,
    "image/jpeg"
  );
  return { kind: "jpg", bytes: result.bytes };
}

class ImageError extends Error {
  imageId: string;
  constructor(imageId: string, message: string) {
    super(message);
    this.imageId = imageId;
  }
}

async function createPdfFromImages(
  images: ImageFile[],
  settings: {
    pageSize: PageSize;
    orientation: Orientation;
    margin: Margin;
    optimize: boolean;
  },
  onProgress: (done: number, total: number) => void
): Promise<Blob> {
  const pdf = await PDFDocument.create();

  for (let i = 0; i < images.length; i++) {
    const image = images[i];

    try {
      const prepared = await prepareImage(image.file, settings.optimize);
      const embedded =
        prepared.kind === "png"
          ? await pdf.embedPng(prepared.bytes)
          : await pdf.embedJpg(prepared.bytes);

      const layout = layoutPage(
        embedded.width,
        embedded.height,
        settings.pageSize,
        settings.orientation,
        settings.margin
      );

      const page = pdf.addPage([layout.pageW, layout.pageH]);
      page.drawImage(embedded, {
        x: layout.x,
        y: layout.y,
        width: layout.w,
        height: layout.h,
      });
    } catch (err) {
      console.error("Could not add image:", image.file.name, err);
      throw new ImageError(
        image.id,
        `Couldn't add "${image.file.name}". The file may be damaged or not a real image.`
      );
    }

    onProgress(i + 1, images.length);
    await tick(); // let the browser repaint the progress bar
  }

  const pdfBytes = await pdf.save();
  const arrayBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(arrayBuffer).set(pdfBytes);

  return new Blob([arrayBuffer], { type: "application/pdf" });
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function JpgToPdfPage() {
  const addImagesInputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<ImageFile[]>([]);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [images, setImages] = useState<ImageFile[]>([]);
  const [pageSize, setPageSize] = useState<PageSize>("a4");
  const [orientation, setOrientation] = useState<Orientation>("auto");
  const [margin, setMargin] = useState<Margin>("none");
  const [optimize, setOptimize] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [badId, setBadId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const isPhone = useMediaQuery("(max-width: 639px)");

  imagesRef.current = images;
  const orderKey = images.map((image) => image.id).join(",");
  const totalBytes = images.reduce((sum, image) => sum + image.file.size, 0);

  // Any change to the images or settings makes an earlier PDF out of date.
  useEffect(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
    setBadId(null);
  }, [orderKey, pageSize, orientation, margin, optimize]);

  // Free the preview pictures when the page closes.
  useEffect(() => {
    return () => {
      imagesRef.current.forEach((image) => URL.revokeObjectURL(image.previewUrl));
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar on phones.
  useEffect(() => {
    if (!isPhone || images.length === 0) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "200px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [isPhone, images.length]);

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  /* ---------- list actions ---------- */

  const addFiles = (selectedFiles: FileList) => {
    const all = Array.from(selectedFiles);
    const valid = all.filter(isImageFile);
    const skipped = all.length - valid.length;

    if (skipped > 0) {
      showNotice(
        valid.length === 0
          ? "Those files aren't JPG, PNG or WebP images."
          : `${plural(skipped, "file")} skipped because ${
              skipped === 1 ? "it isn't" : "they aren't"
            } JPG, PNG or WebP images.`
      );
    }

    if (valid.length === 0) return;

    setImages((previous) => [
      ...previous,
      ...valid.map((file) => ({
        id: makeId(),
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
  };

  const removeImage = (id: string) => {
    setImages((previous) => {
      const target = previous.find((image) => image.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return previous.filter((image) => image.id !== id);
    });
  };

  const clearImages = () => {
    images.forEach((image) => URL.revokeObjectURL(image.previewUrl));
    setImages([]);
    setIsProcessing(false);
  };

  const moveImage = (from: number, to: number) => {
    setImages((previous) => {
      if (to < 0 || to >= previous.length || from === to) return previous;
      const next = [...previous];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const sortByName = () => {
    setImages((previous) =>
      [...previous].sort((a, b) =>
        a.file.name.localeCompare(b.file.name, undefined, {
          numeric: true,
          sensitivity: "base",
        })
      )
    );
  };

  /* ---------- PDF actions ---------- */

  const handleConvert = async () => {
    if (images.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setProgress(0);
    setError("");
    setBadId(null);
    setResultBlob(null);

    try {
      const blob = await createPdfFromImages(
        images,
        { pageSize, orientation, margin, optimize },
        (done, total) => setProgress(done / total)
      );
      setResultBlob(blob);
    } catch (err) {
      console.error("JPG to PDF conversion failed:", err);
      if (err instanceof ImageError) setBadId(err.imageId);
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Something went wrong while creating your PDF."
      );
    } finally {
      setIsProcessing(false);
      setProgress(0);
    }
  };

  const handleDownload = () => {
    if (!resultBlob) return;
    const first = images[0]?.file.name.replace(/\.[^.]+$/, "") ?? "images";
    saveBlob(
      resultBlob,
      images.length === 1 ? `${first}.pdf` : "images-to-pdf.pdf"
    );
  };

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
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(true)}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold transition-colors hover:bg-surface-secondary"
            >
              <Eye size={16} />
              Preview PDF
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Download size={16} />
              Download PDF
            </button>
          </div>

          <button
            type="button"
            onClick={clearImages}
            className="min-h-10 w-full text-sm font-medium text-muted transition-colors hover:text-red-500"
          >
            Start over with new images
          </button>
        </>
      ) : isProcessing ? (
        <>
          <div
            className="h-2 overflow-hidden rounded-full bg-surface-secondary"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${Math.max(4, progress * 100)}%` }}
            />
          </div>

          <button
            type="button"
            disabled
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground opacity-60"
          >
            <Loader2 size={16} className="animate-spin" />
            Creating PDF...
          </button>

          <p className="text-center text-xs text-muted" aria-live="polite">
            Creating your PDF locally. Please keep this tab open.
          </p>
        </>
      ) : (
        <button
          type="button"
          onClick={handleConvert}
          disabled={images.length === 0}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {`Convert ${plural(images.length, "image")} to PDF`}
        </button>
      )}
    </div>
  );

  /* ---------- render ---------- */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert PDF"
        title="JPG to PDF"
        description="Combine your JPG images into one PDF document. Arrange your images in order and customize your page layout."
        hasFiles={images.length > 0}
        uploadPanel={
          <FileDropzone
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            multiple
            title="Drop your images here"
            description="Select JPG, PNG or WebP images to combine into one PDF."
            buttonLabel="Choose images"
            helperText="Your images stay on your device."
            onFilesSelected={addFiles}
          />
        }
        filesPanel={
          images.length > 0 && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-4 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">Your images</h2>
                  <p className="mt-1 text-xs text-muted">
                    {plural(images.length, "image")} · {formatSize(totalBytes)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={clearImages}
                  disabled={isProcessing}
                  className="shrink-0 rounded-lg px-2 py-2 text-sm text-muted transition-colors hover:text-red-500"
                >
                  Clear all
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => addImagesInputRef.current?.click()}
                  disabled={isProcessing}
                  className="min-h-10 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  + Add images
                </button>

                {images.length > 1 && (
                  <button
                    type="button"
                    onClick={sortByName}
                    disabled={isProcessing}
                    className="min-h-10 rounded-full border border-border bg-background px-4 text-sm font-medium transition-colors hover:bg-surface-secondary"
                  >
                    Sort by name
                  </button>
                )}
              </div>

              <input
                ref={addImagesInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files);
                  event.target.value = "";
                }}
              />

              {/* Image list */}
              <ul className="mt-4 space-y-2 sm:max-h-[420px] sm:overflow-y-auto sm:pr-1">
                {images.map((image, index) => (
                  <li
                    key={image.id}
                    draggable={!isProcessing}
                    onDragStart={(event) => {
                      setDragId(image.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", image.id);
                    }}
                    onDragOver={(event) => {
                      if (!dragId) return;
                      event.preventDefault();
                      if (overId !== image.id) setOverId(image.id);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = images.findIndex((item) => item.id === dragId);
                      if (from >= 0) moveImage(from, index);
                      setDragId(null);
                      setOverId(null);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverId(null);
                    }}
                    className={`flex items-center gap-2 rounded-xl border bg-background p-2.5 transition sm:gap-3 sm:p-3 ${
                      badId === image.id
                        ? "border-red-500/60 bg-red-500/5"
                        : overId === image.id && dragId !== image.id
                          ? "border-primary ring-2 ring-primary/30"
                          : "border-border"
                    } ${dragId === image.id ? "opacity-50" : ""}`}
                  >
                    <GripVertical
                      size={16}
                      className="hidden shrink-0 cursor-grab text-muted sm:block"
                      aria-hidden="true"
                    />

                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-surface-secondary">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={image.previewUrl}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute bottom-0.5 left-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-black/65 px-1 text-[10px] font-bold text-white">
                        {index + 1}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-all text-sm font-medium">
                        {image.file.name}
                      </p>
                      <p
                        className={`mt-0.5 text-xs ${
                          badId === image.id ? "text-red-600" : "text-muted"
                        }`}
                      >
                        {badId === image.id
                          ? "Couldn't be read"
                          : formatSize(image.file.size)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        disabled={index === 0 || isProcessing}
                        onClick={() => moveImage(index, index - 1)}
                        aria-label={`Move ${image.file.name} up`}
                        className="flex h-10 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30 sm:w-10"
                      >
                        <ChevronUp size={18} />
                      </button>

                      <button
                        type="button"
                        disabled={index === images.length - 1 || isProcessing}
                        onClick={() => moveImage(index, index + 1)}
                        aria-label={`Move ${image.file.name} down`}
                        className="flex h-10 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30 sm:w-10"
                      >
                        <ChevronDown size={18} />
                      </button>

                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => removeImage(image.id)}
                        aria-label={`Remove ${image.file.name}`}
                        className="flex h-10 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-red-500 sm:w-10"
                      >
                        <X size={17} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              {/* Page size */}
              <div className="mt-6">
                <h3 className="text-sm font-semibold">PDF page size</h3>
                <p className="mt-1 text-xs text-muted">
                  Choose how your images fit into the PDF pages.
                </p>

                <div
                  role="radiogroup"
                  aria-label="PDF page size"
                  className="mt-3 grid grid-cols-3 gap-2 sm:gap-3"
                >
                  {pageSizeOptions.map((option) => {
                    const active = pageSize === option.id;

                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={isProcessing}
                        onClick={() => setPageSize(option.id)}
                        className={`relative min-w-0 rounded-xl border p-3 text-left transition-colors sm:p-4 ${
                          active
                            ? "border-primary bg-primary/10"
                            : "border-border bg-background hover:bg-surface-secondary"
                        }`}
                      >
                        {active && (
                          <Check size={14} className="absolute right-2 top-2" />
                        )}
                        <span className="block text-sm font-semibold">
                          {option.name}
                        </span>
                        <span className="mt-1 block text-xs text-muted">
                          {option.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Orientation and margin */}
              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                {pageSize !== "image" && (
                  <div>
                    <h3 className="text-sm font-semibold">Orientation</h3>
                    <div
                      role="radiogroup"
                      aria-label="Page orientation"
                      className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-border bg-background p-1"
                    >
                      {orientationOptions.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={orientation === option.id}
                          disabled={isProcessing}
                          onClick={() => setOrientation(option.id)}
                          className={`min-h-10 rounded-lg px-1 text-xs font-medium transition-colors sm:text-sm ${
                            orientation === option.id
                              ? "bg-primary text-primary-foreground"
                              : "text-muted hover:bg-surface-secondary"
                          }`}
                        >
                          {option.name}
                        </button>
                      ))}
                    </div>
                    {orientation === "auto" && (
                      <p className="mt-1.5 text-xs text-muted">
                        Wide images get a landscape page.
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <h3 className="text-sm font-semibold">Margin</h3>
                  <div
                    role="radiogroup"
                    aria-label="Page margin"
                    className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-border bg-background p-1"
                  >
                    {marginOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={margin === option.id}
                        disabled={isProcessing}
                        onClick={() => setMargin(option.id)}
                        className={`min-h-10 rounded-lg px-1 text-xs font-medium transition-colors sm:text-sm ${
                          margin === option.id
                            ? "bg-primary text-primary-foreground"
                            : "text-muted hover:bg-surface-secondary"
                        }`}
                      >
                        {option.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* File size */}
              <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-background p-3.5">
                <input
                  type="checkbox"
                  checked={optimize}
                  disabled={isProcessing}
                  onChange={(event) => setOptimize(event.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary,currentColor)]"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    Reduce file size
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">
                    Scales large photos down to about 2500px. Good for phone
                    photos. Leave it off to keep every pixel.
                  </span>
                </span>
              </label>

              {/* Result summary */}
              {resultBlob && (
                <div className="mt-5 rounded-2xl border border-primary/30 bg-primary/5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">
                        PDF created successfully
                      </h3>
                      <p className="mt-1 text-xs text-muted">
                        {plural(images.length, "page")} · {formatSize(resultBlob.size)}
                      </p>
                    </div>
                    <ShieldCheck size={20} className="shrink-0 text-primary" />
                  </div>
                </div>
              )}

              {/* Desktop action area */}
              {!isPhone && <div className="mt-6">{actions}</div>}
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

      {images.length > 0 &&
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