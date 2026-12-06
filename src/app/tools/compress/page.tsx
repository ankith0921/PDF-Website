
"use client";

import { useState } from "react";
import { PDFDocument } from "pdf-lib";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import {
  FileText,
  X,
  ShieldCheck,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

type CompressionLevel = "recommended" | "strong" | "extreme";

interface PDFFile {
  id: string;
  file: File;
}

const compressionSettings = {
  recommended: { scale: 1.5, quality: 0.82 },
  strong: { scale: 1.2, quality: 0.65 },
  extreme: { scale: 1, quality: 0.45 },
};

async function compressPdf(
  file: File,
  level: CompressionLevel
): Promise<Blob> {
  const settings = compressionSettings[level];

  const fileData = new Uint8Array(await file.arrayBuffer());
  const loadingTask = getDocument({ data: fileData });

  try {
    const originalPdf = await loadingTask.promise;
    const compressedPdf = await PDFDocument.create();

    for (let pageNumber = 1; pageNumber <= originalPdf.numPages; pageNumber++) {
      const originalPage = await originalPdf.getPage(pageNumber);

      const originalViewport = originalPage.getViewport({ scale: 1 });
      const renderViewport = originalPage.getViewport({
        scale: settings.scale,
      });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(renderViewport.width);
      canvas.height = Math.ceil(renderViewport.height);

      const context = canvas.getContext("2d");

      if (!context) {
        throw new Error("Could not create a canvas to process this PDF.");
      }

      await originalPage.render({
        canvas,
        canvasContext: context,
        viewport: renderViewport,
      }).promise;

      const imageBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new Error("Could not compress a PDF page."));
          },
          "image/jpeg",
          settings.quality
        );
      });

      const imageBytes = await imageBlob.arrayBuffer();
      const embeddedImage = await compressedPdf.embedJpg(imageBytes);

      const newPage = compressedPdf.addPage([
        originalViewport.width,
        originalViewport.height,
      ]);

      newPage.drawImage(embeddedImage, {
        x: 0,
        y: 0,
        width: originalViewport.width,
        height: originalViewport.height,
      });

      canvas.width = 0;
      canvas.height = 0;
    }

    const compressedBytes = await compressedPdf.save();

    const outputBuffer = new ArrayBuffer(compressedBytes.byteLength);
    new Uint8Array(outputBuffer).set(compressedBytes);

    return new Blob([outputBuffer], {
      type: "application/pdf",
    });
  } finally {
    await loadingTask.destroy();
  }
}

export default function CompressPDFPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [compressionLevel, setCompressionLevel] =
    useState<CompressionLevel>("recommended");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const addFile = (selectedFiles: FileList) => {
    const file = Array.from(selectedFiles).find(
      (item) => item.type === "application/pdf"
    );

    if (!file) return;

    setPdfFile({
      id: crypto.randomUUID(),
      file,
    });
  };

  const formatSize = (bytes: number) => {
    return bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleCompress = async () => {
    if (!pdfFile || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const compressedBlob = await compressPdf(
        pdfFile.file,
        compressionLevel
      );

      setResultBlob(compressedBlob);
    } catch (err) {
      console.error("PDF compression failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while compressing your PDF."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob || !pdfFile) return;

    const url = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `${pdfFile.file.name.replace(/\.pdf$/i, "")}-compressed.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Optimize PDF"
        title="Compress PDF files"
        description="Reduce PDF file sizes while balancing document quality. Everything happens in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to compress."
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
                  onClick={() => setPdfFile(null)}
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

              <div className="mt-6">
                <h3 className="text-sm font-semibold">
                  Choose compression level
                </h3>
                <p className="mt-1 text-xs text-muted">
                  Select the balance between file size and image quality.
                </p>

                <div className="mt-4 space-y-3">
                  {[
                    {
                      id: "recommended",
                      name: "Recommended",
                      description:
                        "Balanced compression with good visual quality.",
                      badge: "Best balance",
                    },
                    {
                      id: "strong",
                      name: "Strong compression",
                      description:
                        "Smaller files with some reduction in image quality.",
                      badge: "Smaller file",
                    },
                    {
                      id: "extreme",
                      name: "Extreme compression",
                      description:
                        "Maximum size reduction with noticeable quality loss.",
                      badge: "Smallest file",
                    },
                  ].map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() =>
                        setCompressionLevel(option.id as CompressionLevel)
                      }
                      className={`w-full rounded-xl border p-4 text-left transition-colors ${
                        compressionLevel === option.id
                          ? "border-primary bg-primary/10"
                          : "border-border bg-background hover:bg-surface-secondary"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">
                          {option.name}
                        </span>
                        <span className="text-[10px] font-medium text-muted">
                          {option.badge}
                        </span>
                      </div>

                      <p className="mt-1 text-xs text-muted">
                        {option.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Compression action */}
              <div className="mt-6">
                <button
                  type="button"
                  onClick={handleCompress}
                  disabled={isProcessing}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isProcessing ? "Compressing PDF..." : "Compress PDF"}
                </button>

                {isProcessing && (
                  <p className="mt-3 text-center text-xs text-muted">
                    Processing your PDF locally. Please keep this tab open.
                  </p>
                )}

                {error && (
                  <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                    {error}
                  </p>
                )}
              </div>

              {/* Compression result */}
              {resultBlob && pdfFile && (
                <div className="mt-5 rounded-2xl border border-border bg-surface-secondary p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={18} className="text-primary" />
                    <h3 className="text-sm font-semibold">
                      Compression complete
                    </h3>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-xs text-muted">Original size</p>
                      <p className="mt-1 text-sm font-semibold">
                        {formatSize(pdfFile.file.size)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-muted">New size</p>
                      <p className="mt-1 text-sm font-semibold">
                        {formatSize(resultBlob.size)}
                      </p>
                    </div>
                  </div>

                  {resultBlob.size < pdfFile.file.size ? (
                    <p className="mt-3 text-sm font-medium text-primary">
                      Reduced by{" "}
                      {(
                        (1 - resultBlob.size / pdfFile.file.size) *
                        100
                      ).toFixed(1)}
                      %
                    </p>
                  ) : (
                    <p className="mt-3 text-xs text-muted">
                      This PDF became larger after compression. Try a different
                      level.
                    </p>
                  )}

                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="w-full rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                    >
                      Download PDF
                    </button>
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
    </>
  );
}
