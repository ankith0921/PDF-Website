
"use client";

import { useRef, useState } from "react";
import { PDFDocument } from "pdf-lib";
import {
  FileImage,
  X,
  ShieldCheck,
} from "lucide-react";

import SiteHeader from "@/components/site-header";
import FileDropzone from "@/components/upload/file-dropzone";
import ToolWorkspace from "@/components/workspace/tool-workspace";
import AdSlot from "@/components/ads/ad-slot";
import PdfPreview from "@/components/workspace/pdf-preview";

interface ImageFile {
  id: string;
  file: File;
  previewUrl: string;
}

type PageSize = "a4" | "letter" | "image";

const PAGE_DIMENSIONS = {
  a4: [595.28, 841.89],
  letter: [612, 792],
} as const;

async function createPdfFromImages(
  images: ImageFile[],
  pageSize: PageSize
): Promise<Blob> {
  const pdf = await PDFDocument.create();

  for (const image of images) {
    const imageBytes = await image.file.arrayBuffer();
    const embeddedImage = await pdf.embedJpg(imageBytes);

    let pageWidth: number;
    let pageHeight: number;

    if (pageSize === "image") {
      pageWidth = embeddedImage.width;
      pageHeight = embeddedImage.height;
    } else {
      [pageWidth, pageHeight] = PAGE_DIMENSIONS[pageSize];
    }

    const page = pdf.addPage([pageWidth, pageHeight]);

    const scale = Math.min(
      pageWidth / embeddedImage.width,
      pageHeight / embeddedImage.height
    );

    const imageWidth = embeddedImage.width * scale;
    const imageHeight = embeddedImage.height * scale;

    page.drawImage(embeddedImage, {
      x: (pageWidth - imageWidth) / 2,
      y: (pageHeight - imageHeight) / 2,
      width: imageWidth,
      height: imageHeight,
    });
  }

  const pdfBytes = await pdf.save();

  const arrayBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(arrayBuffer).set(pdfBytes);

  return new Blob([arrayBuffer], {
    type: "application/pdf",
  });
}

export default function JpgToPdfPage() {
  const addImagesInputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<ImageFile[]>([]);
  const [pageSize, setPageSize] = useState<PageSize>("a4");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const addFiles = (selectedFiles: FileList) => {
    const validFiles = Array.from(selectedFiles).filter(
      (file) =>
        file.type === "image/jpeg" ||
        file.type === "image/jpg"
    );

    const newImages = validFiles.map((file) => ({
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
    }));

    if (newImages.length > 0) {
      setResultBlob(null);
      setError("");
    }

    setImages((previous) => [...previous, ...newImages]);
  };

  const removeImage = (id: string) => {
    setResultBlob(null);
    setError("");

    setImages((previous) => {
      const imageToRemove = previous.find((image) => image.id === id);

      if (imageToRemove) {
        URL.revokeObjectURL(imageToRemove.previewUrl);
      }

      return previous.filter((image) => image.id !== id);
    });
  };

  const clearImages = () => {
    images.forEach((image) => URL.revokeObjectURL(image.previewUrl));
    setImages([]);
    setResultBlob(null);
    setError("");
  };

  const moveImage = (index: number, direction: "up" | "down") => {
    setImages((previous) => {
      const newImages = [...previous];
      const targetIndex =
        direction === "up" ? index - 1 : index + 1;

      if (targetIndex < 0 || targetIndex >= newImages.length) {
        return previous;
      }

      [newImages[index], newImages[targetIndex]] = [
        newImages[targetIndex],
        newImages[index],
      ];

      return newImages;
    });
  };

  const formatSize = (bytes: number) =>
    bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

  const handleConvert = async () => {
    if (images.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const blob = await createPdfFromImages(images, pageSize);
      setResultBlob(blob);
    } catch (err) {
      console.error("JPG to PDF conversion failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while creating your PDF."
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!resultBlob) return;

    const url = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "images-to-pdf.pdf";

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
        title="JPG to PDF"
        description="Combine your JPG images into one PDF document. Arrange your images in order and customize your page layout."
        hasFiles={images.length > 0}
        uploadPanel={
          <FileDropzone
            accept=".jpg,.jpeg,image/jpeg"
            multiple
            title="Drop your JPG images here"
            description="Select multiple JPG images to combine into one PDF."
            buttonLabel="Choose JPG images"
            helperText="Your images stay on your device."
            onFilesSelected={addFiles}
          />
        }
        filesPanel={
          images.length > 0 && (
            <section className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-surface p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">Your images</h2>
                  <p className="mt-1 text-xs text-muted">
                    {images.length} images selected
                  </p>
                </div>

                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => addImagesInputRef.current?.click()}
                    className="text-sm font-medium text-primary hover:opacity-80"
                  >
                    + Add images
                  </button>

                  <button
                    type="button"
                    onClick={clearImages}
                    className="text-sm text-muted hover:text-foreground"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              <input
                ref={addImagesInputRef}
                type="file"
                accept=".jpg,.jpeg,image/jpeg"
                multiple
                className="hidden"
                onChange={(event) => {
                  if (event.target.files) {
                    addFiles(event.target.files);
                  }
                  event.target.value = "";
                }}
              />

              <div className="mt-5 max-h-[360px] space-y-3 overflow-y-auto pr-2">
                {images.map((image, index) => (
                  <div
                    key={image.id}
                    className="flex items-center gap-3 rounded-xl border border-border bg-background p-3"
                  >
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-secondary">
                      <img
                        src={image.previewUrl}
                        alt={image.file.name}
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {image.file.name}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {formatSize(image.file.size)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveImage(index, "up")}
                        aria-label="Move image up"
                        className="rounded-lg p-2 text-muted hover:bg-surface-secondary disabled:opacity-30"
                      >
                        ↑
                      </button>

                      <button
                        type="button"
                        disabled={index === images.length - 1}
                        onClick={() => moveImage(index, "down")}
                        aria-label="Move image down"
                        className="rounded-lg p-2 text-muted hover:bg-surface-secondary disabled:opacity-30"
                      >
                        ↓
                      </button>

                      <button
                        type="button"
                        onClick={() => removeImage(image.id)}
                        aria-label="Remove image"
                        className="rounded-lg p-2 text-muted hover:bg-surface-secondary hover:text-red-500"
                      >
                        <X size={17} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6">
                <h3 className="text-sm font-semibold">PDF page size</h3>
                <p className="mt-1 text-xs text-muted">
                  Choose how your images fit into the PDF pages.
                </p>

                <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
                  {[
                    {
                      id: "a4",
                      name: "A4",
                      description: "Standard document",
                    },
                    {
                      id: "letter",
                      name: "Letter",
                      description: "US standard",
                    },
                    {
                      id: "image",
                      name: "Original",
                      description: "Match image size",
                    },
                  ].map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        const newPageSize = option.id as PageSize;

                        if (newPageSize !== pageSize) {
                          setPageSize(newPageSize);
                          setResultBlob(null);
                        }
                      }}
                      className={`min-w-0 rounded-xl border p-3 text-left transition-colors sm:p-4 ${
                        pageSize === option.id
                          ? "border-primary bg-primary/10"
                          : "border-border bg-background hover:bg-surface-secondary"
                      }`}
                    >
                      <span className="block text-sm font-semibold">
                        {option.name}
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        {option.description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Conversion action */}
              {!resultBlob && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={handleConvert}
                    disabled={isProcessing || images.length === 0}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isProcessing ? "Creating PDF..." : "Convert to PDF"}
                  </button>

                  {isProcessing && (
                    <p className="mt-3 text-center text-xs text-muted">
                      Creating your PDF locally. Please keep this tab open.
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
              {resultBlob && (
                <div className="mt-5 rounded-2xl border border-primary/30 bg-primary/5 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold">
                        PDF created successfully
                      </h3>
                      <p className="mt-1 text-xs text-muted">
                        Your {images.length} images are ready in one PDF.
                      </p>
                    </div>

                    <ShieldCheck size={20} className="text-primary" />
                  </div>

                  <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => setIsPreviewOpen(true)}
                      className="flex flex-1 items-center justify-center rounded-full border border-border bg-surface px-5 py-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-secondary"
                    >
                      Preview PDF
                    </button>

                    <button
                      type="button"
                      onClick={handleDownload}
                      className="flex flex-1 items-center justify-center rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                    >
                      Download PDF
                    </button>
                  </div>
                </div>
              )}

              {error && resultBlob && (
                <p className="mt-3 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600">
                  {error}
                </p>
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
