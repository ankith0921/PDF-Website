
"use client";

import { useState } from "react";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";

import {
  Download,
  Eye,
  ShieldCheck,
  Trash2,
  FileText,
  X,
  Check,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import PdfPreview from "@/components/workspace/pdf-preview";
import AdSlot from "@/components/ads/ad-slot";

interface PDFPage {
  id: number;
  originalPageNumber: number;
  thumbnail: string;
}

export default function DeletePDFPagesPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pages, setPages] = useState<PDFPage[]>([]);
  const [pageCount, setPageCount] = useState(0);

  const [selectedPages, setSelectedPages] = useState<number[]>([]);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");

  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const handleFileSelected = async (files: FileList) => {
    const file = Array.from(files).find(
      (item) =>
        item.type === "application/pdf" ||
        item.name.toLowerCase().endsWith(".pdf")
    );

    if (!file) {
      setError("Please select a valid PDF file.");
      return;
    }

    setIsProcessing(true);
    setError("");
    setPdfFile(null);
    setPages([]);
    setSelectedPages([]);
    setPageCount(0);
    setResultBlob(null);
    setIsPreviewOpen(false);

    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();

      const arrayBuffer = await file.arrayBuffer();

      const pdf = await pdfjsLib.getDocument({
        data: new Uint8Array(arrayBuffer),
      }).promise;

      const thumbnails: PDFPage[] = [];

      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);

        const viewport = page.getViewport({ scale: 0.35 });

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        if (!context) {
          throw new Error("Could not create page thumbnail.");
        }

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        await page.render({
          canvas,
          canvasContext: context,
          viewport,
        }).promise;

        thumbnails.push({
          id: i,
          originalPageNumber: i,
          thumbnail: canvas.toDataURL("image/jpeg", 0.75),
        });

        page.cleanup();

        canvas.width = 0;
        canvas.height = 0;
      }

      setPdfFile(file);
      setPageCount(thumbnails.length);
      setPages(thumbnails);
    } catch (err) {
      console.error("PDF thumbnail generation failed:", err);

      setError(
        "Unable to load this PDF. Please check that it is valid and not password-protected."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const togglePageSelection = (pageNumber: number) => {
    setSelectedPages((current) => {
      const updated = current.includes(pageNumber)
        ? current.filter((page) => page !== pageNumber)
        : [...current, pageNumber];

      setResultBlob(null);
      setIsPreviewOpen(false);

      return updated;
    });

    setError("");
  };

  const clearSelection = () => {
    setSelectedPages([]);
    setResultBlob(null);
    setIsPreviewOpen(false);
    setError("");
  };

  const handleDeletePages = async () => {
    if (!pdfFile || isProcessing || selectedPages.length === 0) {
      return;
    }

    if (selectedPages.length >= pageCount) {
      setError("You cannot delete every page. Keep at least one page.");
      return;
    }

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const sourceBytes = await pdfFile.arrayBuffer();

      const sourcePdf = await PDFDocument.load(sourceBytes);
      const newPdf = await PDFDocument.create();

      const pagesToKeep = pages
        .filter(
          (page) =>
            !selectedPages.includes(page.originalPageNumber)
        )
        .map((page) => page.originalPageNumber - 1);

      const copiedPages = await newPdf.copyPages(
        sourcePdf,
        pagesToKeep
      );

      copiedPages.forEach((page) => {
        newPdf.addPage(page);
      });

      const outputBytes = await newPdf.save();

      const outputBuffer = new ArrayBuffer(outputBytes.byteLength);

      new Uint8Array(outputBuffer).set(outputBytes);

      const blob = new Blob([outputBuffer], {
        type: "application/pdf",
      });

      setResultBlob(blob);
    } catch (err) {
      console.error("PDF page deletion failed:", err);

      setError(
        "Unable to delete pages from this PDF. Please check that the file is valid and not password-protected."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePreview = () => {
    if (!resultBlob) return;

    setIsPreviewOpen(true);
  };

  const handleDownload = () => {
    if (!resultBlob) return;

    const downloadUrl = URL.createObjectURL(resultBlob);

    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = "edited-document.pdf";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
      URL.revokeObjectURL(downloadUrl);
    }, 1000);
  };

  const handleClearFile = () => {
    setPdfFile(null);
    setPages([]);
    setSelectedPages([]);
    setPageCount(0);
    setResultBlob(null);
    setError("");
    setIsPreviewOpen(false);
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Organize PDF"
        title="Delete PDF pages"
        description="Select the pages you don't need and remove them from your PDF. Preview and download your updated document."
        hasFiles={pages.length > 0}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            title="Drop your PDF here"
            description="Select a PDF to view and delete unwanted pages."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-surface p-5 sm:p-6">

            {/* Header */}
            <div className="mb-5 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">
                  Select pages to delete
                </h2>

                <p className="mt-1 text-xs text-muted">
                  {pageCount} {pageCount === 1 ? "page" : "pages"} ·{" "}
                  {selectedPages.length} selected
                </p>
              </div>

              <button
                type="button"
                onClick={handleClearFile}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
              >
                <X size={15} />
                Clear
              </button>
            </div>

            {/* Selection controls */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted">
                Click a page to select or deselect it.
              </p>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={clearSelection}
                  disabled={selectedPages.length === 0}
                  className="text-xs font-medium text-muted transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Deselect all
                </button>
              </div>
            </div>

            {/* Page thumbnails */}
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-4 overflow-y-auto overscroll-contain pb-3 pr-2 sm:grid-cols-4">

              {pages.map((page) => {
                const isSelected = selectedPages.includes(
                  page.originalPageNumber
                );

                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() =>
                      togglePageSelection(page.originalPageNumber)
                    }
                    aria-pressed={isSelected}
                    aria-label={`${
                      isSelected ? "Deselect" : "Select"
                    } page ${page.originalPageNumber} for deletion`}
                    className={`relative flex w-full flex-col items-center gap-3 rounded-2xl border p-3 text-left transition-all ${
                      isSelected
                        ? "border-red-500 bg-red-500/5 ring-2 ring-red-500/20"
                        : "border-border bg-surface hover:border-primary"
                    }`}
                  >
                    {/* Page number and selection indicator */}
                    <div className="flex w-full items-center justify-between">
                      <span className="text-xs font-semibold text-muted">
                        Page {page.originalPageNumber}
                      </span>

                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                          isSelected
                            ? "border-red-500 bg-red-500 text-white"
                            : "border-border bg-background text-transparent"
                        }`}
                      >
                        {isSelected && <Check size={13} />}
                      </span>
                    </div>

                    {/* Thumbnail */}
                    <img
                      src={page.thumbnail}
                      alt={`Page ${page.originalPageNumber}`}
                      className={`h-48 w-full rounded-lg border bg-white object-contain ${
                        isSelected
                          ? "border-red-300"
                          : "border-border"
                      }`}
                    />

                    {/* Selected label */}
                    {isSelected && (
                      <span className="text-xs font-semibold text-red-500">
                        Selected for deletion
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Processing information */}
            {selectedPages.length > 0 && (
              <p className="mt-3 text-center text-xs text-muted">
                {selectedPages.length}{" "}
                {selectedPages.length === 1 ? "page" : "pages"} selected
                for deletion ·{" "}
                {pageCount - selectedPages.length}{" "}
                {pageCount - selectedPages.length === 1
                  ? "page"
                  : "pages"}{" "}
                will remain
              </p>
            )}

            {/* Delete button */}
            {!resultBlob && (
              <button
                type="button"
                onClick={handleDeletePages}
                disabled={
                  selectedPages.length === 0 ||
                  selectedPages.length >= pageCount ||
                  isProcessing
                }
                className="mt-5 inline-flex w-full shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={18} />

                {isProcessing
                  ? "Deleting pages..."
                  : `Delete ${selectedPages.length || ""} ${
                      selectedPages.length === 1
                        ? "page"
                        : "pages"
                    }`}
              </button>
            )}

            {/* Preview and download */}
            {resultBlob && (
              <div className="mt-5 grid shrink-0 grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handlePreview}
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
            )}

            {/* Error */}
            {error && (
              <p className="mt-3 text-center text-sm text-red-500">
                {error}
              </p>
            )}

            {/* Privacy notice */}
            <p className="mt-4 text-center text-xs text-muted">
              Select at least one page, but keep one page in your PDF.
            </p>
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

      {/* PDF Preview */}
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
