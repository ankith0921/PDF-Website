
"use client";

import { useState } from "react";
import { PDFDocument } from "pdf-lib";
import {
  ArrowUp,
  ArrowDown,
  Download,
  Eye,
  FileText,
  X,
  ShieldCheck,
  Plus,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";
import ToolWorkspace from "@/components/workspace/tool-workspace";

interface PDFFile {
  id: string;
  file: File;
}

export default function MergePDFPage() {
  const [files, setFiles] = useState<PDFFile[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [error, setError] = useState("");
  const [mergedPdfBlob, setMergedPdfBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const addFiles = (selectedFiles: FileList) => {
    setMergedPdfBlob(null);

    const pdfFiles = Array.from(selectedFiles)
      .filter((file) => file.type === "application/pdf")
      .map((file) => ({
        id: crypto.randomUUID(),
        file,
      }));

    setFiles((previous) => [...previous, ...pdfFiles]);
    setError("");
  };

  const removeFile = (id: string) => {
    setMergedPdfBlob(null);
    setFiles((previous) => previous.filter((item) => item.id !== id));
  };

  const moveFile = (index: number, direction: -1 | 1) => {
    const newIndex = index + direction;

    if (newIndex < 0 || newIndex >= files.length) return;

    const updatedFiles = [...files];
    setMergedPdfBlob(null);

    [updatedFiles[index], updatedFiles[newIndex]] = [
      updatedFiles[newIndex],
      updatedFiles[index],
    ];

    setFiles(updatedFiles);
  };

  const formatSize = (bytes: number) => {
    return bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleMerge = async () => {
    if (files.length < 2 || isMerging) return;

    setIsMerging(true);
    setError("");

    try {
      const mergedPdf = await PDFDocument.create();

      for (const item of files) {
        const pdfBytes = await item.file.arrayBuffer();
        const sourcePdf = await PDFDocument.load(pdfBytes);

        const copiedPages = await mergedPdf.copyPages(
          sourcePdf,
          sourcePdf.getPageIndices()
        );

        copiedPages.forEach((page) => mergedPdf.addPage(page));
      }

      const mergedBytes = await mergedPdf.save();
      const mergedArrayBuffer = new ArrayBuffer(mergedBytes.byteLength);
      new Uint8Array(mergedArrayBuffer).set(mergedBytes);

      const blob = new Blob([mergedArrayBuffer], {
        type: "application/pdf",
      });

      setMergedPdfBlob(blob);
    } catch (err) {
      console.error("PDF merge failed:", err);

      setError(
        "Unable to merge these PDF files. Please check that they are valid and not password-protected."
      );
    } finally {
      setIsMerging(false);
    }
  };

  const downloadMergedPdf = () => {
    if (!mergedPdfBlob) return;

    const downloadUrl = URL.createObjectURL(mergedPdfBlob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = "merged-document.pdf";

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
          <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-surface p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="font-semibold">Your files</h2>
                <p className="mt-1 text-xs text-muted">
                  {files.length} PDF {files.length === 1 ? "file" : "files"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setFiles([]);
                  setMergedPdfBlob(null);
                }}
                className="text-xs font-medium text-muted transition-colors hover:text-foreground"
              >
                Clear all
              </button>
            </div>

            <div className="min-h-0 max-h-[40vh] flex-none space-y-3 overflow-y-auto overscroll-contain pr-2 lg:max-h-none lg:flex-1">
              {files.map((item, index) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2 rounded-xl border border-border bg-background p-3"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
                    <FileText size={19} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {item.file.name}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {formatSize(item.file.size)}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center">
                    <button
                      type="button"
                      onClick={() => moveFile(index, -1)}
                      disabled={index === 0}
                      aria-label="Move file up"
                      className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30"
                    >
                      <ArrowUp size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => moveFile(index, 1)}
                      disabled={index === files.length - 1}
                      aria-label="Move file down"
                      className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-secondary disabled:opacity-30"
                    >
                      <ArrowDown size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => removeFile(item.id)}
                      aria-label="Remove file"
                      className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <label className="mt-4 flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm font-medium text-muted transition-colors hover:border-primary hover:text-foreground">
              <Plus size={16} />
              Add more PDFs

              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="hidden"
                onChange={(event) => {
                  addFiles(event.target.files!);
                  event.target.value = "";
                }}
              />
            </label>

            <button
              type="button"
              onClick={handleMerge}
              disabled={files.length < 2 || isMerging}
              className="mt-5 w-full shrink-0 rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isMerging ? "Merging PDFs..." : "Merge PDF files"}
            </button>

            {mergedPdfBlob && (
              <div className="mt-3 grid grid-cols-2 gap-3">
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
                  onClick={downloadMergedPdf}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  <Download size={17} />
                  Download PDF
                </button>
              </div>
            )}

            {error && (
              <p className="mt-3 text-center text-sm text-red-500">
                {error}
              </p>
            )}

            {files.length < 2 && (
              <p className="mt-3 text-center text-xs text-muted">
                Add at least two PDF files to continue.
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
