
"use client";

import { useState } from "react";
import {
  FileText,
  X,
  ShieldCheck,
  Download,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

import { convertPdfToWord } from "@/lib/pdf-to-word";

interface PDFFile {
  id: string;
  file: File;
}

interface ConversionResult {
  blob: Blob;
  fileName: string;
  pageCount: number;
}

export default function PdfToWordPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ConversionResult | null>(null);

  const addFile = (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find(
      (item) =>
        item.type === "application/pdf" ||
        item.name.toLowerCase().endsWith(".pdf")
    );

    if (!file) {
      setError("Please select a valid PDF file.");
      return;
    }

    setPdfFile({
      id: crypto.randomUUID(),
      file,
    });

    setResult(null);
    setError("");
  };

  const formatSize = (bytes: number) =>
    bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

  const handleConvert = async () => {
    if (!pdfFile || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResult(null);

    try {
      const converted = await convertPdfToWord(pdfFile.file);
      setResult(converted);
    } catch (err) {
      console.error("PDF to Word conversion failed:", err);

      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while converting your PDF."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!result) return;

    const url = URL.createObjectURL(result.blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = result.fileName;

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const removeFile = () => {
    setPdfFile(null);
    setResult(null);
    setError("");
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert PDF"
        title="PDF to Word"
        description="Convert PDF documents into editable Word files. Everything happens in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to convert into an editable Word file."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={addFile}
          />
        }
        filesPanel={
          pdfFile && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">Your PDF</h2>
                  <p className="mt-1 text-xs text-muted">
                    1 PDF file selected
                  </p>
                </div>

                <button
                  type="button"
                  onClick={removeFile}
                  disabled={isProcessing}
                  aria-label="Remove PDF"
                  className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-secondary hover:text-red-500 disabled:opacity-50"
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

              {/* Conversion action */}
              {!result && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={handleConvert}
                    disabled={isProcessing}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isProcessing
                      ? "Converting PDF..."
                      : "Convert to Word"}
                  </button>

                  {isProcessing && (
                    <p className="mt-3 text-center text-xs text-muted">
                      Extracting text and generating your Word
                      document locally. Please keep this tab open.
                    </p>
                  )}

                  {error && (
                    <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                      {error}
                    </p>
                  )}
                </div>
              )}

              {/* Conversion result */}
              {result && (
                <div className="mt-6 rounded-2xl border border-border bg-surface-secondary p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">
                        Conversion complete
                      </h3>

                      <p className="mt-1 text-xs text-muted">
                        {result.pageCount} PDF{" "}
                        {result.pageCount === 1 ? "page" : "pages"}{" "}
                        processed
                      </p>
                    </div>

                    <ShieldCheck
                      size={20}
                      className="shrink-0 text-primary"
                    />
                  </div>

                  <div className="mt-4 flex items-center gap-3 rounded-xl border border-border bg-background p-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
                      <FileText size={19} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {result.fileName}
                      </p>

                      <p className="mt-1 text-xs text-muted">
                        {formatSize(result.blob.size)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownload}
                    className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                  >
                    <Download size={17} />
                    Download Word file
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setResult(null);
                      setError("");
                    }}
                    className="mt-3 w-full rounded-full border border-border px-6 py-3 text-sm font-semibold transition-colors hover:bg-background"
                  >
                    Convert again
                  </button>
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
    </>
  );
}
