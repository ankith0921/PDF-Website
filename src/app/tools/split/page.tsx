
"use client";

import { useRef, useState } from "react";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import {
  FileText,
  X,
  ShieldCheck,
  Scissors,
  Layers,
  ChevronDown,
  Eye,
  Download,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";

interface PDFFile {
  id: string;
  file: File;
}

export default function SplitPDFPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [showScrollHint, setShowScrollHint] = useState(true);
  const panelRef = useRef<HTMLElement>(null);
  const [pageCount, setPageCount] = useState(0);
  const [splitMode, setSplitMode] = useState<"extract" | "all">("extract");
  const [pageRanges, setPageRanges] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const addFile = async (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find(
      (item) => item.type === "application/pdf"
    );

    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const pdf = await PDFDocument.load(buffer);

      setPdfFile({
        id: crypto.randomUUID(),
        file,
      });

      setPageCount(pdf.getPageCount());
      setPageRanges("");
      setResultBlob(null);
      setError("");
    } catch {
      setError("Unable to read this PDF. Please select a valid PDF file.");
    }
  };

  const formatSize = (bytes: number) => {
    return bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleSplit = async () => {
    if (!pdfFile || isProcessing) return;

    setError("");
    setResultBlob(null);

    try {
      setIsProcessing(true);

      const sourceBytes = await pdfFile.file.arrayBuffer();
      const sourcePdf = await PDFDocument.load(sourceBytes);
      const totalPages = sourcePdf.getPageCount();

      if (splitMode === "extract") {
        if (!pageRanges.trim()) {
          setError("Please enter the page numbers you want to extract.");
          return;
        }

        const selectedPages = new Set<number>();

        const parts = pageRanges.split(",");

        for (const part of parts) {
          const range = part.trim();

          if (!range) {
            throw new Error("Please enter a valid page range.");
          }

          const match = range.match(/^(\d+)(?:\s*-\s*(\d+))?$/);

          if (!match) {
            throw new Error(
              "Invalid format. Use page numbers like 1-3, 5, 8-10."
            );
          }

          const start = Number(match[1]);
          const end = Number(match[2] ?? match[1]);

          if (
            start < 1 ||
            end < 1 ||
            start > totalPages ||
            end > totalPages ||
            start > end
          ) {
            throw new Error(
              `Please enter page numbers between 1 and ${totalPages}.`
            );
          }

          for (let page = start; page <= end; page++) {
            selectedPages.add(page - 1);
          }
        }

        const outputPdf = await PDFDocument.create();

        const copiedPages = await outputPdf.copyPages(
          sourcePdf,
          Array.from(selectedPages)
        );

        copiedPages.forEach((page) => outputPdf.addPage(page));

        const pdfBytes = await outputPdf.save();

        setResultBlob(
          new Blob([pdfBytes as BlobPart], {
            type: "application/pdf",
          })
        );
      } else {
        const zip = new JSZip();

        for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
          const outputPdf = await PDFDocument.create();

          const [copiedPage] = await outputPdf.copyPages(
            sourcePdf,
            [pageIndex]
          );

          outputPdf.addPage(copiedPage);

          const pdfBytes = await outputPdf.save();

          zip.file(
            `page-${pageIndex + 1}.pdf`,
            pdfBytes
          );
        }

        const zipBlob = await zip.generateAsync({
          type: "blob",
          compression: "DEFLATE",
        });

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
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;

    const downloadUrl = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");
    const fileName = pdfFile.file.name.replace(/\.pdf$/i, "");

    link.href = downloadUrl;
    link.download =
      splitMode === "extract"
        ? `${fileName}-split.pdf`
        : `${fileName}-split-pages.zip`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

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
            <section
              ref={panelRef}
              onScroll={(event) => {
                setShowScrollHint(event.currentTarget.scrollTop < 10);
              }}
              className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">Your PDF</h2>
                  <p className="mt-1 text-xs text-muted">
                    1 PDF file selected
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPdfFile(null);
                    setPageCount(0);
                    setPageRanges("");
                    setResultBlob(null);
                    setError("");
                  }}
                  aria-label="Remove PDF"
                  className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-background p-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
                  <FileText size={20} />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {pdfFile.file.name}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {formatSize(pdfFile.file.size)}
                  </p>
                </div>
              </div>

              <div className="mt-6 space-y-5">
                <div>
                  <h3 className="text-sm font-semibold">Choose how to split</h3>
                  <p className="mt-1 text-xs text-muted">
                    Your PDF contains {pageCount} pages.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSplitMode("extract");
                      setResultBlob(null);
                      setError("");
                    }}
                    className={`rounded-xl border p-4 text-left transition-colors ${
                      splitMode === "extract"
                        ? "border-primary bg-primary/10"
                        : "border-border bg-background hover:bg-surface-secondary"
                    }`}
                  >
                    <Scissors size={20} className="mb-3" />
                    <p className="text-sm font-semibold">Extract pages</p>
                    <p className="mt-1 text-xs text-muted">
                      Select specific pages
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSplitMode("all");
                      setResultBlob(null);
                      setError("");
                    }}
                    className={`rounded-xl border p-4 text-left transition-colors ${
                      splitMode === "all"
                        ? "border-primary bg-primary/10"
                        : "border-border bg-background hover:bg-surface-secondary"
                    }`}
                  >
                    <Layers size={20} className="mb-3" />
                    <p className="text-sm font-semibold">Split all pages</p>
                    <p className="mt-1 text-xs text-muted">
                      One PDF per page
                    </p>
                  </button>
                </div>

                {splitMode === "extract" && (
                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Pages to extract
                    </label>
                    <input
                      type="text"
                      value={pageRanges}
                      onChange={(event) => {
                        setPageRanges(event.target.value);
                        setResultBlob(null);
                        setError("");
                      }}
                      placeholder="Example: 1-3, 5, 8-10"
                      className="w-full rounded-xl border border-border bg-background px-4 py-3 text-sm outline-none transition focus:border-primary"
                    />
                    <p className="mt-2 text-xs text-muted">
                      Enter page numbers or ranges separated by commas.
                    </p>
                  </div>
                )}

                <div className="rounded-xl bg-surface-secondary p-3">
                  <p className="text-xs text-muted">
                    {splitMode === "extract"
                      ? "Selected pages will be combined into one new PDF."
                      : `This will create ${pageCount} separate PDF files.`}
                  </p>
                </div>
              </div>

              {error && (
                <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                  {error}
                </div>
              )}

              {resultBlob && (
                <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
                  <p className="text-sm font-medium">Your PDF is ready!</p>
                  <p className="mt-1 text-xs text-muted">
                    {splitMode === "extract"
                      ? "Your extracted PDF is ready to download."
                      : "Your ZIP archive containing individual PDF pages is ready."}
                  </p>

                  <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                    {splitMode === "extract" && (
                      <button
                        type="button"
                        onClick={() => setIsPreviewOpen(true)}
                        className="flex flex-1 items-center justify-center gap-2 rounded-full border border-border bg-surface px-5 py-4 text-sm font-medium text-foreground transition-colors hover:bg-surface-secondary"
                      >
                        <Eye size={18} />
                        Preview PDF
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleDownload}
                      className="flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-5 py-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                    >
                      <Download size={18} />
                      {splitMode === "extract" ? "Download PDF" : "Download ZIP"}
                    </button>
                  </div>
                </div>
              )}

              {!resultBlob && (
                <button
                  type="button"
                  onClick={handleSplit}
                  disabled={isProcessing}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Scissors size={17} />
                  {isProcessing ? "Splitting PDF..." : "Split PDF"}
                </button>
              )}

              {showScrollHint && splitMode === "extract" && !resultBlob && (
                <div className="sticky bottom-0 z-10 mt-4 flex justify-center bg-surface/95 py-3">
                  <div className="flex items-center gap-2 rounded-full border border-border bg-surface-secondary px-4 py-2 text-xs font-medium text-muted shadow-sm">
                    <ChevronDown size={15} className="animate-bounce" />
                    Scroll down to continue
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
