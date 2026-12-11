"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { PDFDocument, degrees } from "pdf-lib";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  PenLine,
  ShieldCheck,
  Eye,
  Upload,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Layers,
  Plus,
  X,
  Copy,
  MousePointer2,
  Check,
  Info,
} from "lucide-react";
import {
  Great_Vibes,
  Allura,
  Dancing_Script,
  Sacramento,
  Alex_Brush,
  Mrs_Saint_Delafield,
  Herr_Von_Muellerhoff,
  Homemade_Apple,
  Yellowtail,
  Caveat,
} from "next/font/google";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

/* ------------------------------------------------------------------ */
/* Signature fonts (loaded by Next, so they work offline-in-browser)   */
/* ------------------------------------------------------------------ */

const greatVibes = Great_Vibes({ subsets: ["latin"], weight: "400", display: "swap" });
const allura = Allura({ subsets: ["latin"], weight: "400", display: "swap" });
const dancing = Dancing_Script({ subsets: ["latin"], display: "swap" });
const sacramento = Sacramento({ subsets: ["latin"], weight: "400", display: "swap" });
const alexBrush = Alex_Brush({ subsets: ["latin"], weight: "400", display: "swap" });
const saintDelafield = Mrs_Saint_Delafield({ subsets: ["latin"], weight: "400", display: "swap" });
const herrVon = Herr_Von_Muellerhoff({ subsets: ["latin"], weight: "400", display: "swap" });
const homemade = Homemade_Apple({ subsets: ["latin"], weight: "400", display: "swap" });
const yellowtail = Yellowtail({ subsets: ["latin"], weight: "400", display: "swap" });
const caveat = Caveat({ subsets: ["latin"], display: "swap" });

interface SignatureFont {
  id: string;
  label: string;
  className: string;
  family: string;
}

const SIGNATURE_FONTS: SignatureFont[] = [
  { id: "great-vibes", label: "Great Vibes", ...pick(greatVibes) },
  { id: "allura", label: "Allura", ...pick(allura) },
  { id: "dancing", label: "Dancing Script", ...pick(dancing) },
  { id: "sacramento", label: "Sacramento", ...pick(sacramento) },
  { id: "alex-brush", label: "Alex Brush", ...pick(alexBrush) },
  { id: "saint-delafield", label: "Saint Delafield", ...pick(saintDelafield) },
  { id: "herr-von", label: "Herr Von", ...pick(herrVon) },
  { id: "yellowtail", label: "Yellowtail", ...pick(yellowtail) },
  { id: "homemade", label: "Homemade Apple", ...pick(homemade) },
  { id: "caveat", label: "Caveat", ...pick(caveat) },
];

function pick(font: { className: string; style: { fontFamily: string } }) {
  return { className: font.className, family: font.style.fontFamily };
}

const INK_COLORS = [
  { value: "#111827", label: "Black" },
  { value: "#1D4ED8", label: "Blue" },
  { value: "#0B2A6F", label: "Navy" },
  { value: "#15803D", label: "Green" },
];

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

type SignatureMode = "draw" | "type" | "upload";

interface Signature {
  url: string;
  width: number;
  height: number;
}

/** A signature placed on a page. All values are fractions of the page as displayed. */
interface Placement {
  id: string;
  page: number; // 1-based
  x: number; // left edge, fraction of page width
  y: number; // top edge, fraction of page height
  w: number; // width, fraction of page width
}

interface PageSize {
  width: number;
  height: number;
}

type PdfPageProxy = Awaited<ReturnType<PDFDocumentProxy["getPage"]>>;

const MIN_W = 0.06;
const DEFAULT_W = 0.26;

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

let idCounter = 0;
function makeId(): string {
  idCounter += 1;
  return `sig-${Date.now().toString(36)}-${idCounter}`;
}

/* ------------------------------------------------------------------ */
/* Signature image helpers                                             */
/* ------------------------------------------------------------------ */

/** Crops a canvas to the visible ink and returns a transparent PNG. */
function trimToSignature(source: HTMLCanvasElement, padding = 6): Signature | null {
  const ctx = source.getContext("2d");
  if (!ctx) return null;

  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < 0) return null;

  minX = Math.max(0, minX - padding);
  minY = Math.max(0, minY - padding);
  maxX = Math.min(width - 1, maxX + padding);
  maxY = Math.min(height - 1, maxY + padding);

  const out = document.createElement("canvas");
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;

  const outCtx = out.getContext("2d");
  if (!outCtx) return null;

  outCtx.drawImage(source, minX, minY, out.width, out.height, 0, 0, out.width, out.height);

  return { url: out.toDataURL("image/png"), width: out.width, height: out.height };
}

function renderTypedSignature(name: string, family: string, color: string): Signature | null {
  const size = 130;
  const padding = 60;

  const probe = document.createElement("canvas").getContext("2d");
  if (!probe) return null;

  probe.font = `${size}px ${family}`;
  const textWidth = Math.ceil(probe.measureText(name).width);

  const canvas = document.createElement("canvas");
  canvas.width = Math.min(6000, textWidth + padding * 2);
  canvas.height = size * 2.4;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.font = `${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(name, padding, canvas.height * 0.62);

  return trimToSignature(canvas);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Unable to read the signature image."));
    image.src = src;
  });
}

/**
 * Turns a photo or scan of a signature on paper into transparent ink.
 * Paper is not pure white in photos (grey, shadows, uneven light), so instead of a
 * fixed brightness cut-off we estimate the local paper brightness and keep only
 * pixels that are clearly darker than the paper around them.
 */
function removePaperBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): void {
  const total = width * height;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    lum[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }

  // Paper brightness per block = a high percentile (ignores the ink itself).
  const block = Math.max(12, Math.round(Math.min(width, height) / 10));
  const gx = Math.max(1, Math.ceil(width / block));
  const gy = Math.max(1, Math.ceil(height / block));
  const grid = new Float32Array(gx * gy);

  for (let by = 0; by < gy; by++) {
    for (let bx = 0; bx < gx; bx++) {
      const samples: number[] = [];
      const x1 = Math.min(width, (bx + 1) * block);
      const y1 = Math.min(height, (by + 1) * block);
      for (let y = by * block; y < y1; y += 2) {
        for (let x = bx * block; x < x1; x += 2) samples.push(lum[y * width + x]);
      }
      samples.sort((p, q) => p - q);
      grid[by * gx + bx] = samples.length
        ? samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.85))]
        : 255;
    }
  }

  const hi = 0.97 - (clamp(strength, 0, 100) / 100) * 0.17; // fully transparent above this ratio
  const lo = hi - 0.25; // fully opaque below this ratio

  for (let y = 0; y < height; y++) {
    // Bilinear interpolation between block centres keeps the paper estimate smooth.
    const fy = clamp(y / block - 0.5, 0, gy - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(gy - 1, y0 + 1);
    const ty = fy - y0;

    for (let x = 0; x < width; x++) {
      const fx = clamp(x / block - 0.5, 0, gx - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(gx - 1, x0 + 1);
      const tx = fx - x0;

      const top = grid[y0 * gx + x0] * (1 - tx) + grid[y0 * gx + x1] * tx;
      const bottom = grid[y1 * gx + x0] * (1 - tx) + grid[y1 * gx + x1] * tx;
      const paper = Math.max(40, top * (1 - ty) + bottom * ty);

      const i = y * width + x;
      const o = i * 4;
      const ratio = lum[i] / paper;
      let alpha = clamp((hi - ratio) / (hi - lo), 0, 1);
      if (alpha < 0.05) alpha = 0;

      // Even out the lighting on the ink colour and keep it dark.
      const k = (255 / paper) * 0.8;
      data[o] = Math.min(255, data[o] * k);
      data[o + 1] = Math.min(255, data[o + 1] * k);
      data[o + 2] = Math.min(255, data[o + 2] * k);
      data[o + 3] = Math.round(Math.min(data[o + 3] / 255, alpha) * 255);
    }
  }

  removeEdgeSpecks(data, width, height);
}

/**
 * Photos often have a dark edge, a shadow line or a page border along one side.
 * Drop ink blobs that touch the image edge and are much smaller than the main signature.
 */
function removeEdgeSpecks(data: Uint8ClampedArray, width: number, height: number): void {
  const total = width * height;
  const label = new Int32Array(total); // 0 = unvisited / no ink
  const stack = new Int32Array(total);
  const areas: number[] = [0];
  const touches: boolean[] = [false];

  for (let start = 0; start < total; start++) {
    if (label[start] !== 0 || data[start * 4 + 3] < 40) continue;

    const id = areas.length;
    let area = 0;
    let edge = false;
    let top = 0;
    stack[top++] = start;
    label[start] = id;

    while (top > 0) {
      const i = stack[--top];
      area++;
      const x = i % width;
      const y = (i - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = true;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (label[n] === 0 && data[n * 4 + 3] >= 40) {
            label[n] = id;
            stack[top++] = n;
          }
        }
      }
    }

    areas.push(area);
    touches.push(edge);
  }

  const largest = Math.max(0, ...areas);
  for (let i = 0; i < total; i++) {
    const id = label[i];
    if (id !== 0 && touches[id] && areas[id] < largest * 0.35) data[i * 4 + 3] = 0;
  }
}

async function processUploadedSignature(
  dataUrl: string,
  removeBackground: boolean,
  strength: number
): Promise<Signature> {
  const image = await loadImage(dataUrl);

  const maxSide = 1200;
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Unable to process the signature image.");

  if (removeBackground) {
    // Ignore a thin border: photos often have a dark edge line there.
    const mx = image.naturalWidth * 0.025;
    const my = image.naturalHeight * 0.025;
    ctx.drawImage(
      image,
      mx,
      my,
      image.naturalWidth - mx * 2,
      image.naturalHeight - my * 2,
      0,
      0,
      canvas.width,
      canvas.height
    );
  } else {
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  }

  if (removeBackground) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    removePaperBackground(img.data, canvas.width, canvas.height, strength);
    ctx.putImageData(img, 0, 0);
  }

  const result = trimToSignature(canvas);
  if (!result) {
    throw new Error(
      removeBackground
        ? "No signature found. Try lowering the cleanup strength or turn off “Remove background”."
        : "The signature image is empty."
    );
  }

  return result;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1];
  if (!base64) throw new Error("Invalid signature image.");

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/* ------------------------------------------------------------------ */
/* Writing signatures into the PDF                                     */
/* ------------------------------------------------------------------ */

/**
 * Placements are stored relative to the page as the user sees it.
 * pdf-lib works on the unrotated page, so rotated pages (90/180/270)
 * need their coordinates converted and the image rotated to stay upright.
 */
async function applySignatures(
  file: File,
  signature: Signature,
  placements: Placement[]
): Promise<Blob> {
  const pdf = await PDFDocument.load(await file.arrayBuffer());
  const pages = pdf.getPages();
  const image = await pdf.embedPng(dataUrlToBytes(signature.url));
  const aspect = signature.height / signature.width;

  for (const p of placements) {
    const page = pages[p.page - 1];
    if (!page) continue;

    const { width: W, height: H } = page.getSize();
    const rot = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360;

    const dispW = rot === 90 || rot === 270 ? H : W;
    const dispH = rot === 90 || rot === 270 ? W : H;

    const w = p.w * dispW;
    const h = w * aspect;

    // Centre of the signature as displayed (origin top-left).
    const X = p.x * dispW + w / 2;
    const Y = p.y * dispH + h / 2;

    // Convert to unrotated page coordinates (origin bottom-left).
    let cu: number;
    let cv: number;
    if (rot === 0) {
      cu = X;
      cv = H - Y;
    } else if (rot === 90) {
      cu = Y;
      cv = X;
    } else if (rot === 180) {
      cu = W - X;
      cv = Y;
    } else {
      cu = W - Y;
      cv = H - X;
    }

    const rad = (rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    // pdf-lib rotates around the bottom-left corner, so work back from the centre.
    const x = cu - (w / 2) * cos + (h / 2) * sin;
    const y = cv - (w / 2) * sin - (h / 2) * cos;

    page.drawImage(image, { x, y, width: w, height: h, rotate: degrees(rot) });
  }

  const saved = await pdf.save();
  const buffer = new ArrayBuffer(saved.byteLength);
  new Uint8Array(buffer).set(saved);
  return new Blob([buffer], { type: "application/pdf" });
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

interface DragState {
  mode: "move" | "resize";
  id: string;
  startX: number;
  startY: number;
  orig: { x: number; y: number; w: number };
  rectW: number;
  rectH: number;
}

/** True while the screen matches the media query. Used to switch to the phone layout. */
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

export default function SignPDFPage() {
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);

  const [viewerEl, setViewerEl] = useState<HTMLDivElement | null>(null);
  const pageCanvasRef = useRef<HTMLCanvasElement>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize | null>(null);
  const [sideEl, setSideEl] = useState<HTMLDivElement | null>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  /** True once the current signature has been added; the add buttons hide until the signature changes. */
  const [signatureAdded, setSignatureAdded] = useState(false);
  const [viewerBox, setViewerBox] = useState({ width: 0, height: 0 });
  const [pageRendering, setPageRendering] = useState(false);

  const [mode, setMode] = useState<SignatureMode>("draw");
  const [ink, setInk] = useState(INK_COLORS[0].value);

  const [drawnSignature, setDrawnSignature] = useState<Signature | null>(null);

  const [typedName, setTypedName] = useState("");
  const [fontId, setFontId] = useState(SIGNATURE_FONTS[0].id);
  const [typedSignature, setTypedSignature] = useState<Signature | null>(null);

  const [uploadSource, setUploadSource] = useState("");
  const [removeBackground, setRemoveBackground] = useState(true);
  const [cleanup, setCleanup] = useState(50);
  const [uploadedSignature, setUploadedSignature] = useState<Signature | null>(null);

  const [placements, setPlacements] = useState<Placement[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  /** Below the large-screen breakpoint the page is a two-step flow with a fixed bottom bar. */
  const compact = useMediaQuery("(max-width: 1023px)");
  const [step, setStep] = useState<1 | 2>(1);
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepsRef = useRef<HTMLDivElement>(null);
  const loadCounter = useRef(0);

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 5000);
  };

  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Keep the end of the page clear of the fixed action bar.
  useEffect(() => {
    if (!compact || !pdfFile) return;

    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = "170px";
    return () => {
      document.body.style.paddingBottom = previous;
    };
  }, [compact, pdfFile]);

  const goStep = (next: 1 | 2) => {
    setStep(next);
    requestAnimationFrame(() =>
      stepsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
    );
  };

  const signature =
    mode === "draw" ? drawnSignature : mode === "type" ? typedSignature : uploadedSignature;

  const aspect = signature ? signature.height / signature.width : 0.3;
  const font = SIGNATURE_FONTS.find((f) => f.id === fontId) ?? SIGNATURE_FONTS[0];

  /** Height of a signature as a fraction of the page height. */
  const heightFraction = useCallback(
    (w: number) => (pageSize ? (w * pageSize.width * aspect) / pageSize.height : w * aspect),
    [pageSize, aspect]
  );

  const clearResult = useCallback(() => {
    setResultBlob(null);
    setIsPreviewOpen(false);
  }, []);

  // Any change to what will be written invalidates the previous result.
  useEffect(() => {
    clearResult();
  }, [signature, placements, clearResult]);

  // A new or changed signature brings the add buttons back.
  useEffect(() => {
    setSignatureAdded(false);
  }, [signature]);

  /* ----------------------------- PDF loading ---------------------------- */

  const loadPdf = async (file: File) => {
    const id = ++loadCounter.current;
    setError("");
    setPlacements([]);
    setSelectedId(null);
    setCurrentPage(1);
    setPageSize(null);
    setPdfDoc((old) => {
      void old?.loadingTask.destroy();
      return null;
    });

    try {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();

      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      if (loadCounter.current !== id) {
        void doc.loadingTask.destroy();
        return;
      }
      setStep(1);
      setPdfFile(file);
      setPdfDoc(doc);
      setNumPages(doc.numPages);
    } catch (err) {
      if (loadCounter.current !== id) return;
      setPdfFile(null);
      const name = (err as { name?: string })?.name;
      // The error area only exists once a file is loaded, so these go in a notice.
      showNotice(
        name === "PasswordException"
          ? "This PDF is password protected. Remove the password first."
          : "This PDF could not be opened. It may be damaged."
      );
    }
  };

  useEffect(() => {
    return () => {
      void pdfDoc?.loadingTask.destroy();
    };
  }, [pdfDoc]);

  /* ------------------------ "Scroll for more" hint ---------------------- */

  useEffect(() => {
    if (!sideEl) return;

    const update = () =>
      setMoreBelow(sideEl.scrollHeight - sideEl.scrollTop - sideEl.clientHeight > 12);
    update();

    sideEl.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(sideEl);
    const mutation = new MutationObserver(update);
    mutation.observe(sideEl, { childList: true, subtree: true, attributes: true });

    return () => {
      sideEl.removeEventListener("scroll", update);
      resize.disconnect();
      mutation.disconnect();
    };
  }, [sideEl]);

  /* ----------------------------- Page viewer ---------------------------- */

  useEffect(() => {
    if (!viewerEl) return;

    const update = () => {
      const style = getComputedStyle(viewerEl);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const width = Math.floor(Math.max(0, viewerEl.clientWidth - padX));
      const height = Math.floor(Math.max(0, viewerEl.clientHeight - padY));

      // Ignore tiny changes (scrollbars appearing, sub-pixel rounding) so the page never jitters.
      setViewerBox((old) =>
        Math.abs(old.width - width) < 3 && Math.abs(old.height - height) < 3
          ? old
          : { width, height }
      );
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(viewerEl);
    return () => observer.disconnect();
  }, [viewerEl]);

  useEffect(() => {
    if (!pdfDoc || !viewerBox.width) return;

    let cancelled = false;

    (async () => {
      setPageRendering(true);
      try {
        const page: PdfPageProxy = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        const base = page.getViewport({ scale: 1 });
        const cssScale = Math.min(viewerBox.width, 900) / base.width;

        setPageSize({ width: base.width * cssScale, height: base.height * cssScale });

        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: cssScale * ratio });
        const canvas = pageCanvasRef.current;
        if (!canvas) return;

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);

        renderTaskRef.current?.cancel();
        const task = page.render({
          canvas,
          canvasContext: canvas.getContext("2d"),
          viewport,
        } as unknown as Parameters<PdfPageProxy["render"]>[0]);
        renderTaskRef.current = task;

        await task.promise;
      } catch {
        // A cancelled render throws; nothing to do.
      } finally {
        if (!cancelled) setPageRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [pdfDoc, currentPage, viewerBox.width, viewerBox.height]);

  /* ---------------------------- Draw signature -------------------------- */

  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDrawDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.setPointerCapture(event.pointerId);
    const { x, y } = canvasPoint(event);

    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();

    isDrawingRef.current = true;
  };

  const handleDrawMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) return;

    const { x, y } = canvasPoint(event);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleDrawUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const canvas = drawCanvasRef.current;
    if (canvas) setDrawnSignature(trimToSignature(canvas));
  };

  const clearDrawing = () => {
    const canvas = drawCanvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setDrawnSignature(null);
  };

  /** Recolour existing strokes when the ink colour changes. */
  const changeInk = (color: string) => {
    setInk(color);

    const canvas = drawCanvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx && drawnSignature) {
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
      setDrawnSignature(trimToSignature(canvas));
    }
  };

  /* ---------------------------- Type signature -------------------------- */

  useEffect(() => {
    const name = typedName.trim();
    if (mode !== "type" || !name) {
      setTypedSignature(null);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        await document.fonts.load(`130px ${font.family}`, name);
      } catch {
        // Fall through and render with whatever is available.
      }
      if (!cancelled) setTypedSignature(renderTypedSignature(name, font.family, ink));
    })();

    return () => {
      cancelled = true;
    };
  }, [typedName, font.family, ink, mode]);

  /* --------------------------- Upload signature ------------------------- */

  const handleUpload = (file: File | undefined) => {
    if (!file) return;

    const isImage =
      ["image/png", "image/jpeg"].includes(file.type) || /\.(png|jpe?g)$/i.test(file.name);

    if (!isImage) {
      setError("Please upload a PNG or JPG signature image.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setError("");
        setUploadSource(reader.result);
      }
    };
    reader.onerror = () => setError("Unable to read the uploaded signature.");
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (!uploadSource) {
      setUploadedSignature(null);
      return;
    }

    let cancelled = false;

    processUploadedSignature(uploadSource, removeBackground, cleanup)
      .then((sig) => {
        if (!cancelled) {
          setUploadedSignature(sig);
          setError("");
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setUploadedSignature(null);
          setError(err instanceof Error ? err.message : "Unable to process the image.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [uploadSource, removeBackground, cleanup]);

  /* ------------------------------ Placements ---------------------------- */

  const pagePlacements = useMemo(
    () => placements.filter((p) => p.page === currentPage),
    [placements, currentPage]
  );

  const selected = placements.find((p) => p.id === selectedId) ?? null;

  const updatePlacement = useCallback((id: string, patch: Partial<Placement>) => {
    setPlacements((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  const removePlacement = (id: string) => {
    setPlacements((list) => list.filter((p) => p.id !== id));
    setSelectedId((current) => (current === id ? null : current));
  };

  const addToCurrentPage = () => {
    if (!signature) return;

    const w = selected?.w ?? DEFAULT_W;
    const h = heightFraction(w);
    const offset = (pagePlacements.length % 5) * 0.03;

    const placement: Placement = {
      id: makeId(),
      page: currentPage,
      x: clamp(0.5 - w / 2 + offset, 0, 1 - w),
      y: clamp(0.72 + offset, 0, 1 - h),
      w,
    };

    setPlacements((list) => [...list, placement]);
    setSelectedId(placement.id);
    setSignatureAdded(true);
  };

  const duplicatePlacement = (source: Placement) => {
    const h = heightFraction(source.w);
    const copy: Placement = {
      id: makeId(),
      page: source.page,
      x: clamp(source.x + 0.04, 0, 1 - source.w),
      y: clamp(source.y + 0.04, 0, 1 - h),
      w: source.w,
    };

    setPlacements((list) => [...list, copy]);
    setSelectedId(copy.id);
    setSignatureAdded(true);
  };

  const addToEveryPage = () => {
    if (!signature || numPages === 0) return;

    const base = selected ?? { x: 0.62, y: 0.82, w: DEFAULT_W };
    const have = new Set(placements.map((p) => p.page));
    const added: Placement[] = [];

    for (let page = 1; page <= numPages; page++) {
      if (have.has(page)) continue;
      added.push({ id: makeId(), page, x: base.x, y: base.y, w: base.w });
    }

    if (added.length) setPlacements((list) => [...list, ...added]);
    setSignatureAdded(true);
  };

  /* ---------------------------- Drag and resize ------------------------- */

  const startDrag = (
    event: ReactPointerEvent<HTMLElement>,
    placement: Placement,
    dragMode: "move" | "resize"
  ) => {
    const box = pageBoxRef.current;
    if (!box) return;

    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);

    const rect = box.getBoundingClientRect();
    dragRef.current = {
      mode: dragMode,
      id: placement.id,
      startX: event.clientX,
      startY: event.clientY,
      orig: { x: placement.x, y: placement.y, w: placement.w },
      rectW: rect.width,
      rectH: rect.height,
    };

    setSelectedId(placement.id);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || !pageSize) return;

    const dx = (event.clientX - drag.startX) / drag.rectW;
    const dy = (event.clientY - drag.startY) / drag.rectH;

    if (drag.mode === "move") {
      const h = heightFraction(drag.orig.w);
      updatePlacement(drag.id, {
        x: clamp(drag.orig.x + dx, 0, 1 - drag.orig.w),
        y: clamp(drag.orig.y + dy, 0, 1 - h),
      });
    } else {
      const maxByHeight =
        (1 - drag.orig.y) / ((pageSize.width * aspect) / pageSize.height || 1);
      const maxW = Math.max(MIN_W, Math.min(1 - drag.orig.x, maxByHeight));
      updatePlacement(drag.id, { w: clamp(drag.orig.w + dx, MIN_W, maxW) });
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const handleOverlayKey = (event: ReactKeyboardEvent<HTMLDivElement>, p: Placement) => {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      removePlacement(p.id);
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
      event.preventDefault();
      duplicatePlacement(p);
      return;
    }

    const step = event.shiftKey ? 0.02 : 0.005;
    const h = heightFraction(p.w);
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };

    const move = moves[event.key];
    if (!move) return;

    event.preventDefault();
    updatePlacement(p.id, {
      x: clamp(p.x + move[0], 0, 1 - p.w),
      y: clamp(p.y + move[1], 0, 1 - h),
    });
  };

  const changeSelectedWidth = (w: number) => {
    if (!selected) return;
    const maxByHeight = heightFraction(1) > 0 ? (1 - selected.y) / heightFraction(1) : 1;
    const maxW = Math.max(MIN_W, Math.min(1 - selected.x, maxByHeight));
    updatePlacement(selected.id, { w: clamp(w, MIN_W, maxW) });
  };

  /* --------------------------------- Sign ------------------------------- */

  const handleSign = async () => {
    if (!pdfFile || !signature || placements.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const blob = await applySignatures(pdfFile, signature, placements);
      setResultBlob(blob);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign this PDF.");
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadName = `${(pdfFile?.name ?? "document").replace(/\.pdf$/i, "")}-signed.pdf`;

  const handleDownload = () => {
    if (!resultBlob) return;

    const url = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const resetFile = () => {
    loadCounter.current += 1;
    setStep(1);
    setPdfFile(null);
    setPdfDoc(null);
    setPlacements([]);
    setSelectedId(null);
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  };

  const canSign = !!signature && placements.length > 0 && !isProcessing;

  const tabClass = (active: boolean) =>
    `min-h-11 rounded-xl border px-2 py-2.5 text-sm font-medium capitalize transition ${
      active
        ? "border-primary bg-primary/10 text-foreground"
        : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
    }`;

  /* ----------------------- Fixed bottom bar (phone) ---------------------- */

  const barButton =
    "flex min-h-12 items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50";

  const bottomBar = resultBlob ? (
    <div className="space-y-2">
      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted">
        <Check size={13} className="shrink-0 text-primary" />
        Signed · {(resultBlob.size / 1024 / 1024).toFixed(2)} MB
      </p>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setIsPreviewOpen(true)}
          className={`${barButton} border border-border bg-surface hover:bg-surface-secondary`}
        >
          <Eye size={17} />
          Preview PDF
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className={`${barButton} bg-primary text-primary-foreground hover:bg-primary-hover`}
        >
          Download PDF
        </button>
      </div>

      <button
        type="button"
        onClick={resetFile}
        className="min-h-10 w-full text-sm font-medium text-muted transition hover:text-foreground"
      >
        Sign another PDF
      </button>
    </div>
  ) : step === 1 ? (
    <div className="space-y-2">
      {!signature && (
        <p className="text-center text-xs text-muted">
          Draw, type or upload your signature to continue.
        </p>
      )}
      <button
        type="button"
        onClick={() => goStep(2)}
        disabled={!signature}
        className={`${barButton} w-full bg-primary text-primary-foreground hover:bg-primary-hover`}
      >
        Next: place it on your PDF
        <ChevronRight size={18} />
      </button>
    </div>
  ) : (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="text-center text-xs text-red-500">
          {error}
        </p>
      )}
      <p className="text-center text-xs text-muted" aria-live="polite">
        {placements.length > 0
          ? `${placements.length} ${placements.length === 1 ? "signature" : "signatures"} placed`
          : "Tap Add, then drag your signature into place."}
      </p>

      {placements.length === 0 ? (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => goStep(1)}
            className={`${barButton} shrink-0 border border-border bg-surface hover:bg-surface-secondary`}
          >
            <PenLine size={17} />
            Edit
          </button>
          <button
            type="button"
            onClick={addToCurrentPage}
            disabled={!signature}
            className={`${barButton} flex-1 bg-primary text-primary-foreground hover:bg-primary-hover`}
          >
            <Plus size={17} />
            Add to page {currentPage}
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => goStep(1)}
            aria-label="Edit signature"
            className={`${barButton} shrink-0 border border-border bg-surface px-3.5 hover:bg-surface-secondary`}
          >
            <PenLine size={17} />
          </button>
          <button
            type="button"
            onClick={addToCurrentPage}
            disabled={!signature}
            className={`${barButton} shrink-0 border border-border bg-surface px-3.5 hover:bg-surface-secondary`}
          >
            <Plus size={16} />
            Page {currentPage}
          </button>
          <button
            type="button"
            onClick={handleSign}
            disabled={!canSign}
            className={`${barButton} flex-1 bg-primary text-primary-foreground hover:bg-primary-hover`}
          >
            {isProcessing ? "Signing PDF..." : "Sign PDF"}
          </button>
        </div>
      )}
    </div>
  );

  /* -------------------------------- Render ------------------------------ */

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Sign PDF"
        title="Sign PDF"
        description="Create your signature, then drag it anywhere on your PDF."
        hasFiles={!!pdfFile}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF here"
            description="Select a PDF document to sign."
            buttonLabel="Choose PDF"
            helperText="PDF files only"
            onFilesSelected={(files: FileList) => {
              const file = files[0];
              if (!file) return;

              if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
                showNotice("Please choose a PDF file.");
                return;
              }

              void loadPdf(file);
            }}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6 lg:overflow-hidden">
              <div className="-mx-5 -mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-5 pb-4 pt-5 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6 lg:sticky lg:-top-5 lg:z-20 lg:bg-surface/95 lg:backdrop-blur">
                <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <PenLine size={21} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-semibold text-foreground">
                      {pdfFile.name}
                    </h2>
                    <p className="text-xs text-muted">
                      {numPages} {numPages === 1 ? "page" : "pages"} ·{" "}
                      {(pdfFile.size / 1024 / 1024).toFixed(2)} MB
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={resetFile}
                    aria-label="Remove PDF"
                    className="flex h-10 w-10 items-center justify-center rounded-lg text-muted transition hover:bg-surface-hover hover:text-foreground"
                  >
                    <X size={17} />
                  </button>
                </div>

                {!resultBlob ? (
                  <div className="hidden items-center gap-3 lg:flex">
                    <span className="hidden text-xs text-muted sm:inline">
                      {placements.length > 0
                        ? `${placements.length} ${placements.length === 1 ? "signature" : "signatures"} placed`
                        : signature
                          ? "Add your signature to the page"
                          : "Create a signature to begin"}
                    </span>
                    <button
                      type="button"
                      onClick={handleSign}
                      disabled={!canSign}
                      className="flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <PenLine size={16} />
                      {isProcessing ? "Signing PDF..." : "Sign PDF"}
                    </button>
                  </div>
                ) : (
                  <div className="hidden items-center gap-3 lg:flex">
                    <span className="hidden items-center gap-1.5 text-xs font-medium text-foreground sm:flex">
                      <ShieldCheck size={15} className="text-primary" />
                      Signed · {(resultBlob.size / 1024 / 1024).toFixed(2)} MB
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsPreviewOpen(true)}
                      className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm font-medium text-foreground transition hover:bg-surface-hover"
                    >
                      <Eye size={16} />
                      Preview PDF
                    </button>
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover"
                    >
                      Download PDF
                    </button>
                  </div>
                )}
              </div>

              {error && (
                <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-500">
                  {error}
                </p>
              )}

              {compact && (
                <div
                  ref={stepsRef}
                  role="tablist"
                  aria-label="Steps"
                  className="mt-4 grid scroll-mt-4 grid-cols-2 gap-2"
                >
                  {(
                    [
                      { id: 1 as const, label: "Signature" },
                      { id: 2 as const, label: "Place on PDF" },
                    ]
                  ).map((tab) => {
                    const active = step === tab.id;
                    const done = tab.id === 1 && !!signature;
                    const locked = tab.id === 2 && !signature;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        disabled={locked}
                        onClick={() => goStep(tab.id)}
                        className={`flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border bg-surface-secondary text-muted"
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                            active || done
                              ? "bg-primary text-primary-foreground"
                              : "bg-border text-muted"
                          }`}
                        >
                          {done && !active ? <Check size={12} strokeWidth={3} /> : tab.id}
                        </span>
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="mt-4 flex flex-col gap-4 lg:mt-5 lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[360px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-5">
                {/* ------------------------- Controls ------------------------ */}
                <div className="contents lg:relative lg:block lg:min-h-0">
                <div ref={setSideEl} className="contents lg:block lg:h-full lg:space-y-4 lg:overflow-y-auto lg:pr-1">
                  <div className={`space-y-4 rounded-2xl border border-border bg-surface-secondary/40 p-4 ${compact && step !== 1 ? "hidden" : ""}`}>
                  <div>
                    <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground">1</span>
                      Create your signature
                    </h3>

                    <div className="grid grid-cols-3 gap-2">
                      {(["draw", "type", "upload"] as SignatureMode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setMode(m);
                            setError("");
                          }}
                          className={tabClass(mode === m)}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  {mode === "draw" && (
                    <div key="draw">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-sm font-medium text-foreground">
                          Draw your signature
                        </span>
                        <button
                          type="button"
                          onClick={clearDrawing}
                          className="flex min-h-9 items-center gap-1 px-1 text-xs text-muted transition hover:text-foreground"
                        >
                          <Trash2 size={13} />
                          Clear
                        </button>
                      </div>

                      <div className="overflow-hidden rounded-xl border border-border bg-white">
                        <canvas
                          ref={drawCanvasRef}
                          width={900}
                          height={300}
                          className="block h-40 w-full cursor-crosshair touch-none lg:h-[130px]"
                          onPointerDown={handleDrawDown}
                          onPointerMove={handleDrawMove}
                          onPointerUp={handleDrawUp}
                          onPointerCancel={handleDrawUp}
                        />
                      </div>
                      <p className="mt-2 text-xs text-muted">
                        Use your mouse, finger or stylus.
                      </p>
                    </div>
                  )}

                  {mode === "type" && (
                    <div key="type" className="space-y-3">
                      <div>
                        <label
                          htmlFor="sig-name"
                          className="mb-2 block text-sm font-medium text-foreground"
                        >
                          Your name
                        </label>
                        <input
                          id="sig-name"
                          type="text"
                          value={typedName}
                          onChange={(event) => setTypedName(event.target.value)}
                          placeholder="Enter your full name"
                          maxLength={40}
                          className="w-full rounded-xl border border-border bg-surface-secondary px-4 py-3 text-base text-foreground outline-none transition focus:border-primary sm:text-sm"
                        />
                      </div>

                      <div>
                        <span className="mb-2 block text-sm font-medium text-foreground">
                          Choose a style
                        </span>
                        <div
                          role="radiogroup"
                          aria-label="Signature style"
                          className="grid grid-cols-2 gap-2"
                        >
                          {SIGNATURE_FONTS.map((f) => {
                            const active = f.id === fontId;
                            return (
                              <button
                                key={f.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                title={f.label}
                                onClick={() => setFontId(f.id)}
                                className={`flex h-16 items-center justify-center overflow-hidden rounded-xl border bg-white px-2 transition ${
                                  active
                                    ? "border-primary ring-2 ring-primary/30"
                                    : "border-border hover:border-primary/50"
                                }`}
                              >
                                <span
                                  className={`${f.className} truncate text-2xl leading-none text-[#111827]`}
                                >
                                  {typedName.trim() || "Signature"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-2 text-xs text-muted">Style: {font.label}</p>
                      </div>
                    </div>
                  )}

                  {mode === "upload" && (
                    <div key="upload" className="space-y-3">
                      <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-secondary px-4 py-6 text-center transition hover:bg-surface-hover">
                        <Upload size={22} className="text-muted" />
                        <span className="text-sm font-medium text-foreground">
                          {uploadSource ? "Choose a different image" : "Choose signature image"}
                        </span>
                        <span className="text-xs text-muted">PNG or JPG</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          className="hidden"
                          onChange={(event) => {
                            handleUpload(event.target.files?.[0]);
                            event.target.value = "";
                          }}
                        />
                      </label>

                      <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          checked={removeBackground}
                          onChange={(event) => setRemoveBackground(event.target.checked)}
                          className="h-5 w-5 accent-[var(--color-primary,#2563eb)] lg:h-4 lg:w-4"
                        />
                        Remove background
                      </label>

                      {removeBackground && uploadSource && (
                        <div>
                          <div className="mb-1.5 flex items-center justify-between text-xs">
                            <label htmlFor="sig-cleanup" className="font-medium text-foreground">
                              Cleanup strength
                            </label>
                            <span className="text-muted">{cleanup}%</span>
                          </div>
                          <input
                            id="sig-cleanup"
                            type="range"
                            min={0}
                            max={100}
                            value={cleanup}
                            onChange={(event) => setCleanup(Number(event.target.value))}
                            className="h-6 w-full touch-manipulation accent-[var(--color-primary,#2563eb)]"
                          />
                          <p className="mt-1 text-xs text-muted">
                            Raise it if grey paper or shadows remain. Lower it if the ink looks faint.
                          </p>
                        </div>
                      )}

                      {uploadSource && (
                        <button
                          type="button"
                          onClick={() => setUploadSource("")}
                          className="min-h-10 text-xs text-red-500"
                        >
                          Remove image
                        </button>
                      )}
                    </div>
                  )}

                  {(mode === "draw" || mode === "type") && (
                    <div>
                      <span className="mb-2 block text-sm font-medium text-foreground">
                        Ink colour
                      </span>
                      <div className="flex gap-3 lg:gap-2">
                        {INK_COLORS.map((c) => (
                          <button
                            key={c.value}
                            type="button"
                            aria-label={c.label}
                            title={c.label}
                            onClick={() => changeInk(c.value)}
                            style={{ backgroundColor: c.value }}
                            className={`h-10 w-10 rounded-full border-2 transition lg:h-8 lg:w-8 ${
                              ink === c.value
                                ? "border-primary ring-2 ring-primary/30"
                                : "border-transparent"
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Preview of the finished signature */}
                  <div>
                    <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-muted">
                      Your signature
                    </span>
                    <div className="flex h-24 items-center justify-center rounded-xl border border-border bg-white p-3">
                      {signature ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={signature.url}
                          alt="Your signature"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-xs text-neutral-400">
                          Nothing yet. Create your signature above.
                        </span>
                      )}
                    </div>
                  </div>

                  </div>

                  <div className={`order-2 rounded-2xl border border-border bg-surface-secondary/40 p-4 lg:order-none ${compact && step !== 2 ? "hidden" : ""}`}>
                    <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground">2</span>
                      Place it on your PDF
                    </h3>

                    {signatureAdded && placements.length > 0 && (
                      <p className="rounded-xl bg-primary/10 px-3 py-2.5 text-xs leading-5 text-foreground">
                        Signature added. Drag it on the page to position it, or drag the corner to resize.
                      </p>
                    )}

                    {compact && placements.length === 0 && (
                      <p className="rounded-xl bg-primary/10 px-3 py-2.5 text-xs leading-5 text-foreground">
                        Tap “Add to page {currentPage}” at the bottom of the screen, then drag
                        your signature into place on the page above.
                      </p>
                    )}

                    {(!signatureAdded || placements.length === 0) && (
                    <div className="hidden gap-2 lg:grid">
                      <button
                        type="button"
                        onClick={addToCurrentPage}
                        disabled={!signature}
                        className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Plus size={16} />
                        Add to page {currentPage}
                      </button>

                      {numPages > 1 && (
                        <button
                          type="button"
                          onClick={addToEveryPage}
                          disabled={!signature}
                          className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-border bg-surface px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Copy size={15} />
                          Add to every page
                        </button>
                      )}
                    </div>
                    )}

                    {selected && (
                      <div className="mt-4 rounded-xl border border-border bg-surface p-4">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-foreground">
                            Selected signature
                          </span>
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-foreground">
                            Page {selected.page}
                          </span>
                        </div>

                        <div className="mt-4">
                          <div className="mb-2 flex items-center justify-between text-xs">
                            <label htmlFor="sig-size" className="font-medium text-foreground">
                              Size
                            </label>
                            <span className="text-muted">{Math.round(selected.w * 100)}%</span>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label="Make smaller"
                              onClick={() => changeSelectedWidth(selected.w - 0.02)}
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-secondary text-base leading-none lg:h-8 lg:w-8 text-foreground transition hover:bg-surface-hover"
                            >
                              −
                            </button>

                            <input
                              id="sig-size"
                              type="range"
                              min={MIN_W * 100}
                              max={80}
                              value={Math.round(selected.w * 100)}
                              onChange={(event) =>
                                changeSelectedWidth(Number(event.target.value) / 100)
                              }
                              style={{
                                background: `linear-gradient(to right, var(--color-primary, #2563eb) ${
                                  ((selected.w * 100 - MIN_W * 100) / (80 - MIN_W * 100)) * 100
                                }%, var(--color-border, #e5e7eb) 0)`,
                              }}
                              className="h-1.5 w-full cursor-pointer appearance-none rounded-full [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow"
                            />

                            <button
                              type="button"
                              aria-label="Make larger"
                              onClick={() => changeSelectedWidth(selected.w + 0.02)}
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-secondary text-base leading-none lg:h-8 lg:w-8 text-foreground transition hover:bg-surface-hover"
                            >
                              +
                            </button>
                          </div>

                          <div className="mt-3 grid grid-cols-3 gap-2">
                            {[
                              { label: "Small", w: 0.16 },
                              { label: "Medium", w: 0.26 },
                              { label: "Large", w: 0.4 },
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => changeSelectedWidth(preset.w)}
                                className={`min-h-10 rounded-lg border px-2 py-1.5 text-xs font-medium transition lg:min-h-0 ${
                                  Math.abs(selected.w - preset.w) < 0.02
                                    ? "border-primary bg-primary/10 text-foreground"
                                    : "border-border bg-surface-secondary text-muted hover:bg-surface-hover"
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="mt-4 flex gap-2 border-t border-border pt-4">
                          {numPages > 1 && (
                            <button
                              type="button"
                              onClick={addToEveryPage}
                              className="flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-surface-secondary px-3 py-2 text-xs font-medium text-foreground transition hover:bg-surface-hover"
                            >
                              <Copy size={13} />
                              Copy to all pages
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Delete this signature"
                            onClick={() => removePlacement(selected.id)}
                            className="flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium text-red-500 transition hover:bg-red-500/10"
                          >
                            <Trash2 size={13} />
                            Delete
                          </button>
                        </div>
                      </div>
                    )}

                    {placements.length > 0 && (
                      <div className="mt-4">
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-medium text-foreground">
                            Placed ({placements.length})
                          </span>
                          <button
                            type="button"
                            onClick={addToCurrentPage}
                            disabled={!signature}
                            className="py-1.5 text-muted underline transition hover:text-foreground disabled:opacity-50"
                          >
                            + Add to page {currentPage}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPlacements([]);
                              setSelectedId(null);
                            }}
                            className="py-1.5 text-muted underline transition hover:text-foreground"
                          >
                            Remove all
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {[...placements]
                            .sort((x, y) => x.page - y.page)
                            .map((p) => (
                              <span
                                key={p.id}
                                className={`inline-flex items-center overflow-hidden rounded-full border text-xs transition ${
                                  p.id === selectedId
                                    ? "border-primary bg-primary/10 text-foreground"
                                    : "border-border bg-surface-secondary text-muted"
                                }`}
                              >
                                <button
                                  type="button"
                                  title={`Go to page ${p.page}`}
                                  onClick={() => {
                                    setCurrentPage(p.page);
                                    setSelectedId(p.id);
                                  }}
                                  className="py-2 pl-3 pr-2 hover:text-foreground lg:py-1 lg:pl-2.5 lg:pr-1.5"
                                >
                                  Page {p.page}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Remove signature on page ${p.page}`}
                                  onClick={() => removePlacement(p.id)}
                                  className="py-2 pl-1 pr-3 hover:text-red-500 lg:py-1 lg:pl-0.5 lg:pr-2"
                                >
                                  <X size={11} />
                                </button>
                              </span>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {moreBelow && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-20 items-end justify-center bg-gradient-to-t from-[var(--color-surface,#fff)] to-transparent pb-2 lg:flex">
                    <button
                      type="button"
                      onClick={() =>
                        sideEl?.scrollBy({ top: sideEl.clientHeight * 0.8, behavior: "smooth" })
                      }
                      className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md transition hover:bg-surface-hover"
                    >
                      Scroll for more options
                      <ChevronDown size={14} className="animate-bounce" />
                    </button>
                  </div>
                )}
                </div>

                {/* --------------------------- Page viewer -------------------------- */}
                <div className={`order-1 flex min-w-0 flex-col lg:order-none lg:min-h-0 ${compact && step !== 2 ? "hidden" : ""}`}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Previous page"
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        disabled={currentPage <= 1}
                        className="rounded-lg border border-border bg-surface-secondary p-2.5 text-foreground transition hover:bg-surface-hover disabled:opacity-40 lg:p-2"
                      >
                        <ChevronLeft size={16} />
                      </button>

                      <span className="flex items-center gap-1.5 text-sm text-foreground">
                        Page
                        <input
                          type="number"
                          min={1}
                          max={numPages}
                          value={currentPage}
                          onChange={(event) => {
                            const n = Number(event.target.value);
                            if (Number.isFinite(n) && n >= 1) {
                              setCurrentPage(clamp(Math.floor(n), 1, numPages));
                            }
                          }}
                          aria-label="Page number"
                          className="w-16 rounded-lg border border-border bg-surface-secondary px-2 py-2 text-center text-base text-foreground outline-none focus:border-primary sm:text-sm lg:w-14 lg:py-1.5"
                        />
                        of {numPages}
                      </span>

                      <button
                        type="button"
                        aria-label="Next page"
                        onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                        disabled={currentPage >= numPages}
                        className="rounded-lg border border-border bg-surface-secondary p-2.5 text-foreground transition hover:bg-surface-hover disabled:opacity-40 lg:p-2"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>

                    <div className="flex items-center gap-3">
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      <MousePointer2 size={13} />
                      {signature
                        ? "Drag to move · drag the corner to resize"
                        : "Create a signature to place it"}
                    </p>
                    </div>
                  </div>

                  <div
                    ref={setViewerEl}
                    className="flex overflow-auto rounded-2xl border border-border bg-surface-secondary p-2 sm:p-3 lg:[scrollbar-gutter:stable] lg:min-h-0 lg:flex-1"
                  >
                    <div
                      ref={pageBoxRef}
                      className="relative m-auto shrink-0 select-none bg-white shadow-lg"
                      style={{
                        width: pageSize?.width ?? "100%",
                        height: pageSize?.height ?? 480,
                      }}
                      onPointerDown={() => setSelectedId(null)}
                    >
                      <canvas
                        ref={pageCanvasRef}
                        className="absolute inset-0 h-full w-full"
                        style={{ opacity: pageRendering && !pageSize ? 0.6 : 1 }}
                      />

                      {pageSize &&
                        signature &&
                        pagePlacements.map((p) => {
                          const isSelected = p.id === selectedId;
                          return (
                            <div
                              key={p.id}
                              role="button"
                              tabIndex={0}
                              aria-label={`Signature on page ${p.page}. Arrow keys move it, Delete removes it.`}
                              onPointerDown={(event) => startDrag(event, p, "move")}
                              onPointerMove={moveDrag}
                              onPointerUp={endDrag}
                              onPointerCancel={endDrag}
                              onFocus={() => setSelectedId(p.id)}
                              onKeyDown={(event) => handleOverlayKey(event, p)}
                              className={`absolute cursor-move touch-none outline-none ${
                                isSelected
                                  ? "ring-2 ring-primary"
                                  : "hover:ring-2 hover:ring-primary/40"
                              }`}
                              style={{
                                left: `${p.x * 100}%`,
                                top: `${p.y * 100}%`,
                                width: `${p.w * 100}%`,
                                height: `${heightFraction(p.w) * 100}%`,
                              }}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={signature.url}
                                alt=""
                                draggable={false}
                                className="pointer-events-none h-full w-full"
                              />

                              {isSelected && (
                                <>
                                  <div
                                    role="toolbar"
                                    aria-label="Signature actions"
                                    onPointerDown={(event) => event.stopPropagation()}
                                    className={`absolute z-20 flex items-center gap-0.5 rounded-xl bg-neutral-900/95 p-1 shadow-lg ${
                                      p.y < 0.14 ? "top-full mt-3" : "-top-12"
                                    } ${
                                      p.x < 0.3
                                        ? "left-0"
                                        : p.x + p.w > 0.7
                                          ? "right-0"
                                          : "left-1/2 -translate-x-1/2"
                                    }`}
                                  >
                                    {[
                                      {
                                        label: "Duplicate (Ctrl+D)",
                                        icon: <Copy size={15} />,
                                        run: () => duplicatePlacement(p),
                                      },
                                      ...(numPages > 1
                                        ? [
                                            {
                                              label: "Copy to all pages",
                                              icon: <Layers size={15} />,
                                              run: addToEveryPage,
                                            },
                                          ]
                                        : []),
                                      {
                                        label: "Make smaller",
                                        icon: <span className="text-base leading-none">−</span>,
                                        run: () => changeSelectedWidth(p.w - 0.03),
                                      },
                                      {
                                        label: "Make larger",
                                        icon: <span className="text-base leading-none">+</span>,
                                        run: () => changeSelectedWidth(p.w + 0.03),
                                      },
                                    ].map((action) => (
                                      <button
                                        key={action.label}
                                        type="button"
                                        title={action.label}
                                        aria-label={action.label}
                                        onClick={action.run}
                                        className="flex h-9 w-9 items-center justify-center rounded-lg text-white transition hover:bg-white/15 lg:h-8 lg:w-8"
                                      >
                                        {action.icon}
                                      </button>
                                    ))}

                                    <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/20" />

                                    <button
                                      type="button"
                                      title="Delete (Del)"
                                      aria-label="Delete signature"
                                      onClick={() => removePlacement(p.id)}
                                      className="flex h-9 w-9 items-center justify-center rounded-lg text-red-400 transition hover:bg-red-500/20 lg:h-8 lg:w-8"
                                    >
                                      <Trash2 size={15} />
                                    </button>
                                  </div>

                                  <div
                                    aria-label="Resize signature"
                                    onPointerDown={(event) => startDrag(event, p, "resize")}
                                    onPointerMove={moveDrag}
                                    onPointerUp={endDrag}
                                    onPointerCancel={endDrag}
                                    className="absolute -bottom-3 -right-3 h-6 w-6 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-primary shadow after:absolute after:-inset-3 after:content-[''] lg:-bottom-2 lg:-right-2 lg:h-4 lg:w-4"
                                  />
                                </>
                              )}
                            </div>
                          );
                        })}

                      {pageSize && pagePlacements.length === 0 && signature && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
                          <span className="rounded-full bg-black/70 px-3 py-1.5 text-xs text-white">
                            {compact
                              ? "Tap Add below, then drag it into place"
                              : `Click “Add to page ${currentPage}”, then drag it into place`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <div className="flex items-center justify-center gap-2 text-xs text-muted">
            <ShieldCheck size={14} />
            Files are processed locally in your browser
          </div>
        }
      />

      {pdfFile && compact && createPortal(
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)] backdrop-blur">
          {bottomBar}
        </div>,
        document.body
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