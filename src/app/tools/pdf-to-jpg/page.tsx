
"use client";

import { useState } from "react";
import JSZip from "jszip";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import { FileImage, X, ShieldCheck } from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

interface PDFFile {
  id: string;
  file: File;
}

type ImageQuality = "standard" | "high" | "maximum";

const imageQualitySettings = {
  standard: 1.5,
  high: 2,
  maximum: 3,
};

async function convertPdfToJpg(
  file: File,
  quality: ImageQuality
): Promise<{ name: string; blob: Blob }[]> {
  const scale = imageQualitySettings[quality];
  const fileData = new Uint8Array(await file.arrayBuffer());

  const loadingTask = getDocument({ data: fileData });

  try {
    const pdf = await loadingTask.promise;
    const images: { name: string; blob: Blob }[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);

      const context = canvas.getContext("2d");

      if (!context) {
        throw new Error("Could not create an image canvas.");
      }

      await page.render({
        canvas,
        canvasContext: context,
        viewport,
      }).promise;

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new Error(`Could not convert page ${pageNumber}.`));
          },
          "image/jpeg",
          0.92
        );
      });

      images.push({
        name: `page-${String(pageNumber).padStart(3, "0")}.jpg`,
        blob,
      });

      canvas.width = 0;
      canvas.height = 0;
    }

    return images;
  } finally {
    await loadingTask.destroy();
  }
}

export default function PdfToJpgPage() {
  const [pdfFile, setPdfFile] = useState<PDFFile | null>(null);
  const [imageQuality, setImageQuality] =
    useState<ImageQuality>("high");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [convertedImages, setConvertedImages] = useState<
    { name: string; blob: Blob }[] | null
  >(null);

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

  const formatSize = (bytes: number) =>
    bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

  const handleConvert = async () => {
    if (!pdfFile || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setConvertedImages(null);

    try {
      const images = await convertPdfToJpg(pdfFile.file, imageQuality);
      setConvertedImages(images);
    } catch (err) {
      console.error("PDF to JPG conversion failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while converting your PDF."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadAll = async () => {
    if (!convertedImages?.length) return;

    try {
      const zip = new JSZip();

      convertedImages.forEach((image) => {
        zip.file(image.name, image.blob);
      });

      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const link = document.createElement("a");

      link.href = url;
      link.download = "converted-images.zip";

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("ZIP creation failed:", err);
      setError("Could not create the ZIP file. Please try again.");
    }
  };

  const handleDownloadImage = (image: { name: string; blob: Blob }) => {
    const url = URL.createObjectURL(image.blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = image.name;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Convert PDF"
        title="PDF to JPG"
        description="Convert PDF pages into high-quality JPG images. Everything happens in your browser."
        hasFiles={Boolean(pdfFile)}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            multiple={false}
            title="Drop your PDF file here"
            description="Select one PDF document to convert into images."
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
                  <FileImage size={20} />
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
                <h3 className="text-sm font-semibold">Image quality</h3>
                <p className="mt-1 text-xs text-muted">
                  Choose the resolution for your converted JPG images.
                </p>

                <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
                  {[
                    {
                      id: "standard",
                      name: "Standard",
                      description: "Everyday use",
                      badge: "Smaller",
                    },
                    {
                      id: "high",
                      name: "High",
                      description: "Sharper images",
                      badge: "Recommended",
                    },
                    {
                      id: "maximum",
                      name: "Maximum",
                      description: "More detail",
                      badge: "Best quality",
                    },
                  ].map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        const newQuality = option.id as ImageQuality;

                        if (newQuality !== imageQuality) {
                          setImageQuality(newQuality);
                          setConvertedImages(null);
                          setError("");
                        }
                      }}
                      className={`min-w-0 rounded-xl border p-3 text-left transition-colors sm:p-4 ${
                        imageQuality === option.id
                          ? "border-primary bg-primary/10"
                          : "border-border bg-background hover:bg-surface-secondary"
                      }`}
                    >
                      <span className="block truncate text-sm font-semibold">
                        {option.name}
                      </span>

                      <span className="mt-1 block text-xs text-muted">
                        {option.description}
                      </span>

                      <span className="mt-3 block text-[10px] font-medium text-muted">
                        {option.badge}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Conversion action */}
              {!convertedImages && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={handleConvert}
                    disabled={isProcessing}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isProcessing ? "Converting PDF..." : "Convert to JPG"}
                  </button>

                  {isProcessing && (
                    <p className="mt-3 text-center text-xs text-muted">
                      Converting your PDF pages locally. Please keep this tab
                      open.
                    </p>
                  )}

                  {error && (
                    <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                      {error}
                    </p>
                  )}
                </div>
              )}

              {/* Conversion results */}
              {convertedImages && (
                <div
                  className={`mt-5 flex shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface-secondary p-4 ${
                    convertedImages.length > 1 ? "h-[360px]" : "h-auto"
                  }`}
                >
                  <div className="flex shrink-0 items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">
                        Conversion complete
                      </h3>
                      <p className="mt-1 text-xs text-muted">
                        {convertedImages.length} JPG images created
                      </p>
                    </div>

                    <ShieldCheck size={19} className="text-primary" />
                  </div>

                  <div
                    className={`mt-4 space-y-2 ${
                      convertedImages.length > 1
                        ? "min-h-0 flex-1 overflow-y-auto"
                        : ""
                    }`}
                  >
                    {convertedImages.map((image) => (
                      <div
                        key={image.name}
                        className="flex items-center gap-3 rounded-xl border border-border bg-background p-3"
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
                          <FileImage size={17} />
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">
                            {image.name}
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            {formatSize(image.blob.size)}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleDownloadImage(image)}
                          className="rounded-lg px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-surface-secondary"
                        >
                          Download
                        </button>
                      </div>
                    ))}
                  </div>

                  {convertedImages.length > 1 && (
                    <div className="shrink-0 border-t border-border pt-4">
                      <button
                        type="button"
                        onClick={handleDownloadAll}
                        className="w-full rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                      >
                        Download All as ZIP
                      </button>
                    </div>
                  )}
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
