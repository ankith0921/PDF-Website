"use client";

import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { PDFDocument } from "pdf-lib";
import {
  ArrowUp,
  ArrowDown,
  ArrowDownAZ,
  AlertCircle,
  Download,
  Eye,
  FileText,
  GripVertical,
  Loader2,
  X,
  ShieldCheck,
  Plus,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";
import ToolWorkspace from "@/components/workspace/tool-workspace";

/* ------------------------------------------------------------------ */
/* Types and helpers                                                   */
/* ------------------------------------------------------------------ */

interface PDFFile {
  id: string;
  file: File;
  status: "loading" | "ready" | "error";
  pageCount: number;
  thumb: string | null;
  error: string;
}

// crypto.randomUUID only exists on secure (https) pages
const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Reads the page count and draws a small picture of page 1. */
async function inspectPdf(
  file: File
): Promise<{ pageCount: number; thumb: string | null }> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();

  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  });

  try {
    const doc = await task.promise;
    let thumb: string | null = null;

    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 120 / base.width });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");

      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // `canvas` is required by pdfjs 5+, `canvasContext` by older versions.
        const params = {
          canvas,
          canvasContext: ctx,
          viewport,
        } as unknown as Parameters<typeof page.render>[0];

        await page.render(params).promise;
        thumb = canvas.toDataURL("image/jpeg", 0.75);
      }
      page.cleanup();
    } catch {
      // the picture is optional
    }

    return { pageCount: doc.numPages, thumb };
  } finally {
    await task.destroy();
  }
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function MergeTool() {
  const [files, setFiles] = useState<PDFFile[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [mergedPdfBlob, setMergedPdfBlob] = useState<Blob | null>(null);
  const [mergedPages, setMergedPages] = useState(0);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  // Files removed while still being read are skipped, not processed for nothing.
  const removedRef = useRef<Set<string>>(new Set());
  const [fileDragOver, setFileDragOver] = useState(false);

  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  // Any change to the list makes an earlier merge out of date.
  const invalidateResult = () => {
    setMergedPdfBlob(null);
    setIsPreviewOpen(false);
  };

  const patchFile = (id: string, patch: Partial<PDFFile>) =>
    setFiles((previous) =>
      previous.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );

  const addFiles = (selectedFiles: FileList | null) => {
    if (!selectedFiles) return;
    invalidateResult();

    const picked = Array.from(selectedFiles);
    const pdfs = picked.filter(isPdf);
    const skipped = picked.length - pdfs.length;

    if (pdfs.length === 0) {
      setError("Only PDF files can be merged. Please choose PDF files.");
      return;
    }

    setError(
      skipped > 0
        ? `${plural(skipped, "file")} skipped because ${
            skipped === 1 ? "it isn't a PDF" : "they aren't PDFs"
          }.`
        : ""
    );

    const items: PDFFile[] = pdfs.map((file) => ({
      id: makeId(),
      file,
      status: "loading",
      pageCount: 0,
      thumb: null,
      error: "",
    }));

    setFiles((previous) => [...previous, ...items]);

    // Read each file one after another so big batches don't freeze the tab.
    void (async () => {
      for (const item of items) {
        if (removedRef.current.has(item.id)) continue;

        try {
          const info = await inspectPdf(item.file);
          patchFile(item.id, { status: "ready", ...info });
        } catch (err) {
          const isPassword =
            err instanceof Error && err.name === "PasswordException";
          patchFile(item.id, {
            status: "error",
            error: isPassword
              ? "Password protected. Remove the password first."
              : "Can't be read. The file may be damaged.",
          });
        }
      }
    })();
  };

  const removeFile = (id: string) => {
    invalidateResult();
    removedRef.current.add(id);
    setFiles((previous) => previous.filter((item) => item.id !== id));
  };

  const clearAll = () => {
    invalidateResult();
    files.forEach((item) => removedRef.current.add(item.id));
    setFiles([]);
    setError("");
  };

  const moveTo = (from: number, to: number) => {
    if (from === to || to < 0 || to >= files.length) return;
    invalidateResult();

    const updated = [...files];
    const [moved] = updated.splice(from, 1);
    updated.splice(to, 0, moved);
    setFiles(updated);
  };

  const sortByName = () => {
    invalidateResult();
    setFiles((previous) =>
      [...previous].sort((a, b) =>
        a.file.name.localeCompare(b.file.name, undefined, {
          numeric: true,
          sensitivity: "base",
        })
      )
    );
  };

  const readyFiles = files.filter((item) => item.status === "ready");
  const isReading = files.some((item) => item.status === "loading");
  const hasProblem = files.some((item) => item.status === "error");
  const totalPages = readyFiles.reduce((sum, item) => sum + item.pageCount, 0);
  const totalSize = files.reduce((sum, item) => sum + item.file.size, 0);

  const canMerge =
    files.length >= 2 && !isReading && !hasProblem && !isMerging;

  const handleMerge = async () => {
    if (!canMerge) return;

    setIsMerging(true);
    setError("");
    invalidateResult();

    let currentName = "";

    try {
      const mergedPdf = await PDFDocument.create();

      for (let i = 0; i < files.length; i++) {
        const item = files[i];
        currentName = item.file.name;
        setProgress(`Merging ${i + 1} of ${files.length}...`);

        // let the progress text paint before the heavy work
        await new Promise((resolve) => setTimeout(resolve, 0));

        const sourcePdf = await PDFDocument.load(
          await item.file.arrayBuffer()
        );
        const copiedPages = await mergedPdf.copyPages(
          sourcePdf,
          sourcePdf.getPageIndices()
        );
        copiedPages.forEach((page) => mergedPdf.addPage(page));
      }

      setProgress("Saving...");
      await new Promise((resolve) => setTimeout(resolve, 0));

      const mergedBytes = await mergedPdf.save();
      const mergedArrayBuffer = new ArrayBuffer(mergedBytes.byteLength);
      new Uint8Array(mergedArrayBuffer).set(mergedBytes);

      setMergedPages(mergedPdf.getPageCount());
      setMergedPdfBlob(
        new Blob([mergedArrayBuffer], { type: "application/pdf" })
      );
    } catch (err) {
      console.error("PDF merge failed:", err);

      setError(
        currentName
          ? `Couldn't merge "${currentName}". It may be damaged or password-protected.`
          : "Unable to merge these PDF files. Please check that they are valid."
      );
    } finally {
      setIsMerging(false);
      setProgress("");
    }
  };

  const downloadName = `${(files[0]?.file.name ?? "merged").replace(/\.pdf$/i, "")}-merged.pdf`;

  const downloadMergedPdf = () => {
    if (!mergedPdfBlob) return;

    const downloadUrl = URL.createObjectURL(mergedPdfBlob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = downloadName;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const hasFilesInDrag = (event: DragEvent) =>
    Array.from(event.dataTransfer.types).includes("Files");

  const hint = isReading
    ? "Reading your files..."
    : hasProblem
    ? "Remove the files marked in red to continue."
    : files.length < 2
    ? "Add at least two PDF files to continue."
    : "";

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Organize PDF"
        title="Merge PDF files"
        description="Combine multiple PDF documents into one. Arrange your files in the order you want, then merge them securely in your browser."
        hasFiles={files.length > 0}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple
            title="Drop your PDF files here"
            description="Select two or more PDF documents to combine."
            buttonLabel="Choose PDF files"
            helperText="Your files stay on your device."
            onFilesSelected={addFiles}
          />
        }
        filesPanel={
          <section
            onDragOver={(event) => {
              if (!hasFilesInDrag(event)) return;
              event.preventDefault();
              setFileDragOver(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setFileDragOver(false);
              }
            }}
            onDrop={(event) => {
              if (!hasFilesInDrag(event)) return;
              event.preventDefault();
              setFileDragOver(false);
              addFiles(event.dataTransfer.files);
            }}
            className={`relative flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border bg-surface p-4 transition-colors sm:p-6 ${
              fileDragOver ? "border-primary" : "border-border"
            }`}
          >
            {fileDragOver && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-3xl bg-primary/10 text-sm font-semibold text-foreground">
                Drop PDFs to add them
              </div>
            )}

            <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2 sm:mb-5">
              <div>
                <h2 className="font-semibold">Your files</h2>
                <p className="mt-1 text-xs text-muted">
                  {plural(files.length, "PDF file")}
                  {totalPages > 0 && ` · ${plural(totalPages, "page")}`}
                  {` · ${formatSize(totalSize)}`}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-4 text-sm sm:text-xs">
                {files.length > 1 && (
                  <button
                    type="button"
                    onClick={sortByName}
                    className="inline-flex items-center gap-1.5 py-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
                  >
                    <ArrowDownAZ size={14} />
                    Sort by name
                  </button>
                )}

                <button
                  type="button"
                  onClick={clearAll}
                  className="py-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
                >
                  Clear all
                </button>
              </div>
            </div>

            <div className="min-h-0 max-h-[52vh] flex-none space-y-2.5 overflow-y-auto overscroll-contain sm:space-y-3 sm:pr-2 lg:max-h-none lg:flex-1">
              {files.map((item, index) => (
                <div
                  key={item.id}
                  draggable
                  onDragStart={(event) => {
                    setDragId(item.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (overId !== item.id) setOverId(item.id);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const from = files.findIndex((f) => f.id === dragId);
                    moveTo(from, index);
                    setDragId(null);
                    setOverId(null);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverId(null);
                  }}
                  className={`flex items-center gap-2.5 rounded-xl border bg-background p-2.5 transition sm:gap-3 sm:p-3 ${
                    item.status === "error"
                      ? "border-red-500/40 bg-red-500/5"
                      : overId === item.id && dragId && dragId !== item.id
                      ? "border-primary"
                      : "border-border"
                  } ${dragId === item.id ? "opacity-40" : ""}`}
                >
                  <GripVertical
                    size={16}
                    className="hidden shrink-0 cursor-grab text-muted sm:block"
                    aria-hidden
                  />

                  {/* first-page picture with order number */}
                  <div className="relative flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-secondary">
                    {item.thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.thumb}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    ) : item.status === "loading" ? (
                      <Loader2 size={16} className="animate-spin text-muted" />
                    ) : (
                      <FileText size={18} className="text-muted" />
                    )}

                    <span className="absolute left-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground shadow-sm">
                      {index + 1}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words text-sm font-medium sm:truncate sm:line-clamp-none">
                      {item.file.name}
                    </p>

                    {item.status === "error" ? (
                      <p className="mt-1 flex items-center gap-1 text-xs text-red-600">
                        <AlertCircle size={12} className="shrink-0" />
                        {item.error}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-muted">
                        {item.status === "ready"
                          ? `${plural(item.pageCount, "page")} · `
                          : ""}
                        {formatSize(item.file.size)}
                      </p>
                    )}
                  </div>

                  <div className="-mr-1 flex shrink-0 items-center">
                    <button
                      type="button"
                      onClick={() => moveTo(index, index - 1)}
                      disabled={index === 0}
                      aria-label={`Move ${item.file.name} up`}
                      className="touch-manipulation rounded-lg p-2.5 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30 sm:p-2"
                    >
                      <ArrowUp size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => moveTo(index, index + 1)}
                      disabled={index === files.length - 1}
                      aria-label={`Move ${item.file.name} down`}
                      className="touch-manipulation rounded-lg p-2.5 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30 sm:p-2"
                    >
                      <ArrowDown size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => removeFile(item.id)}
                      aria-label={`Remove ${item.file.name}`}
                      className="touch-manipulation rounded-lg p-2.5 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500 sm:p-2"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <label className="mt-3 flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3.5 text-sm sm:mt-4 font-medium text-muted transition-colors hover:border-primary hover:text-foreground">
              <Plus size={16} />
              Add more PDFs

              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="hidden"
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </label>

            {mergedPdfBlob ? (
              <div className="mt-4 shrink-0 space-y-3 sm:mt-5">
                <p className="text-center text-xs text-muted">
                  Merged into one PDF · {plural(mergedPages, "page")} ·{" "}
                  {formatSize(mergedPdfBlob.size)}
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsPreviewOpen(true)}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-border px-3 py-4 text-sm font-semibold transition-colors hover:bg-surface-secondary"
                  >
                    <Eye size={17} />
                    Preview PDF
                  </button>

                  <button
                    type="button"
                    onClick={downloadMergedPdf}
                    className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-3 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    <Download size={17} />
                    Download PDF
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleMerge}
                disabled={!canMerge}
                aria-busy={isMerging}
                className="mt-4 inline-flex w-full shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40 sm:mt-5"
              >
                {isMerging && <Loader2 size={16} className="animate-spin" />}
                {isMerging ? progress || "Merging PDFs..." : "Merge PDF files"}
              </button>
            )}

            {error && (
              <p role="alert" className="mt-3 shrink-0 text-center text-sm text-red-500">
                {error}
              </p>
            )}

            {!mergedPdfBlob && hint && (
              <p aria-live="polite" className="mt-3 shrink-0 text-center text-xs text-muted">
                {hint}
              </p>
            )}
          </section>
        }
        bottomAd={<AdSlot placement="tool" />}
        footer={
          <>
            <ShieldCheck size={15} />
            Files are processed locally in your browser.
          </>
        }
      />

      {isPreviewOpen && mergedPdfBlob && (
        <PdfPreview
          pdfBlob={mergedPdfBlob}
          onClose={() => setIsPreviewOpen(false)}
          onDownload={downloadMergedPdf}
        />
      )}
    </>
  );
}