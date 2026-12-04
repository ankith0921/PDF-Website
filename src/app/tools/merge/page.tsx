
"use client";

import { useState } from "react";
import { PDFDocument } from "pdf-lib";
import Link from "next/link";
import {
  ArrowLeft,
  FileText,
  X,
  ArrowUp,
  ArrowDown,
  ShieldCheck,
} from "lucide-react";
import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";

interface PDFFile {
  id: string;
  file: File;
}

export default function MergePDFPage() {
  const [files, setFiles] = useState<PDFFile[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [error, setError] = useState("");

  const addFiles = (selectedFiles: FileList | null) => {
    if (!selectedFiles) return;

    const pdfFiles = Array.from(selectedFiles)
      .filter((file) => file.type === "application/pdf")
      .map((file) => ({
        id: crypto.randomUUID(),
        file,
      }));

    setFiles((previous) => [...previous, ...pdfFiles]);
  };

  const removeFile = (id: string) => {
    setFiles((previous) => previous.filter((item) => item.id !== id));
  };

  const moveFile = (index: number, direction: -1 | 1) => {
    const newIndex = index + direction;

    if (newIndex < 0 || newIndex >= files.length) return;

    const updatedFiles = [...files];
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

        copiedPages.forEach((page) => {
          mergedPdf.addPage(page);
        });
      }

      const mergedBytes = await mergedPdf.save();
      const blob = new Blob([mergedBytes], {
        type: "application/pdf",
      });

      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = downloadUrl;
      link.download = "merged-document.pdf";

      document.body.appendChild(link);
      link.click();
      link.remove();

      URL.revokeObjectURL(downloadUrl);
    } catch (err) {
      console.error("PDF merge failed:", err);

      setError(
        "Unable to merge these PDF files. Please check that they are valid and not password-protected."
      );
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <>
      <SiteHeader />

      <main className="min-h-screen bg-background px-5 pb-20 pt-10 sm:px-8">
        <div className="mx-auto max-w-4xl">
          <Link
            href="/tools"
            className="inline-flex items-center gap-2 text-sm text-muted hover:text-foreground"
          >
            <ArrowLeft size={16} />
            All tools
          </Link>

          <div className="mt-10 text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              Organize PDF
            </span>

            <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-5xl">
              Merge PDF files
            </h1>

            <p className="mx-auto mt-4 max-w-xl text-sm leading-7 text-muted sm:text-base">
              Combine multiple PDF documents into one. Arrange your files in
              the order you want, then merge them securely in your browser.
            </p>
          </div>

          <div className="mt-10">
            <FileDropzone
              accept=".pdf,application/pdf"
              multiple
              title="Drop your PDF files here"
              description="Select two or more PDF documents to combine."
              buttonLabel="Choose PDF files"
              helperText="Your files stay on your device."
              onFilesSelected={addFiles}
            />
          </div>

          {files.length > 0 && (
            <section className="mt-8">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">Selected files</h2>
                  <p className="mt-1 text-xs text-muted">
                    {files.length} PDF {files.length === 1 ? "file" : "files"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setFiles([])}
                  className="text-xs font-medium text-muted hover:text-foreground"
                >
                  Clear all
                </button>
              </div>

              <div className="space-y-3">
                {files.map((item, index) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4"
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
                      <FileText size={21} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {item.file.name}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {formatSize(item.file.size)}
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveFile(index, -1)}
                        disabled={index === 0}
                        aria-label="Move file up"
                        className="rounded-lg p-2 text-muted hover:bg-surface-secondary disabled:opacity-30"
                      >
                        <ArrowUp size={16} />
                      </button>

                      <button
                        type="button"
                        onClick={() => moveFile(index, 1)}
                        disabled={index === files.length - 1}
                        aria-label="Move file down"
                        className="rounded-lg p-2 text-muted hover:bg-surface-secondary disabled:opacity-30"
                      >
                        <ArrowDown size={16} />
                      </button>

                      <button
                        type="button"
                        onClick={() => removeFile(item.id)}
                        aria-label="Remove file"
                        className="rounded-lg p-2 text-muted hover:bg-surface-secondary hover:text-red-500"
                      >
                        <X size={17} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleMerge}
                disabled={files.length < 2 || isMerging}
                className="mt-6 w-full rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isMerging ? "Merging PDFs..." : "Merge PDF files"}
              </button>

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
          )}

          <div className="mt-10 flex items-center justify-center gap-2 text-xs text-muted">
            <ShieldCheck size={15} />
            Files are processed locally in your browser.
          </div>
        </div>
      </main>
    </>
  );
}
