"use client";

import { useState } from "react";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import {
  Download,
  Eye,
  ShieldCheck,
  X,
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

function SortablePage({ page }: { page: PDFPage }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: page.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex w-full flex-col items-center gap-3 rounded-2xl border border-border bg-surface p-3"
    >
      <div className="flex w-full items-center justify-between">
        <span className="text-xs font-semibold text-muted">
          Page {page.originalPageNumber}
        </span>

        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag page ${page.originalPageNumber}`}
          className="cursor-grab touch-none rounded-lg p-2 text-muted hover:bg-surface-secondary active:cursor-grabbing"
        >
          <GripVertical size={19} />
        </button>
      </div>

      <img
        src={page.thumbnail}
        alt={`Page ${page.originalPageNumber}`}
        className="h-52 w-full rounded-lg border border-border bg-white object-contain"
      />
    </div>
  );
}

export default function RearrangePDFPage() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pages, setPages] = useState<PDFPage[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleFileSelected = async (files: FileList) => {
    const file = files[0];
    if (!file) return;

    if (file.type !== "application/pdf") {
      setError("Please select a valid PDF file.");
      return;
    }

    setIsProcessing(true);
    setError("");
    setPages([]);
    setResultBlob(null);
    setPdfFile(null);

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
        const viewport = page.getViewport({ scale: 0.3 });

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        if (!context) {
          throw new Error("Could not create page thumbnail.");
        }

        canvas.width = viewport.width;
        canvas.height = viewport.height;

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
      }

      setPdfFile(file);
      setPageCount(pdf.numPages);
      setPages(thumbnails);
    } catch (err) {
      console.error(err);
      setError("Unable to load this PDF. Please try another file.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRearrange = async () => {
    if (!pdfFile || pages.length === 0) return;

    setIsProcessing(true);
    setError("");
    setResultBlob(null);

    try {
      const sourceBytes = await pdfFile.arrayBuffer();
      const sourcePdf = await PDFDocument.load(sourceBytes);
      const newPdf = await PDFDocument.create();

      const orderedPageIndices = pages.map(
        (page) => page.originalPageNumber - 1
      );

      const copiedPages = await newPdf.copyPages(
        sourcePdf,
        orderedPageIndices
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
      console.error(err);
      setError("Unable to rearrange this PDF. Please try another file.");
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
    link.download = "rearranged-document.pdf";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id) return;

    setPages((currentPages) => {
      const oldIndex = currentPages.findIndex(
        (page) => page.id === active.id
      );
      const newIndex = currentPages.findIndex(
        (page) => page.id === over.id
      );

      return arrayMove(currentPages, oldIndex, newIndex);
    });

    setResultBlob(null);
  };

  return (
    <>
      <SiteHeader />

      <ToolWorkspace
        category="Organize PDF"
        title="Rearrange PDF pages"
        description="Reorder your PDF pages easily. Drag and drop pages into your preferred order, then download the updated document."
        hasFiles={pages.length > 0}
        uploadPanel={
          <FileDropzone
            accept=".pdf,application/pdf"
            title="Drop your PDF here"
            description="Select a PDF to view and rearrange its pages."
            buttonLabel="Choose PDF file"
            helperText="Your file stays on your device."
            onFilesSelected={handleFileSelected}
          />
        }
        filesPanel={
          <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-surface p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="font-semibold">Rearrange pages</h2>
                <p className="mt-1 text-xs text-muted">
                  {pageCount} {pageCount === 1 ? "page" : "pages"} · Drag to
                  reorder
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPdfFile(null);
                  setPages([]);
                  setPageCount(0);
                  setResultBlob(null);
                  setError("");
                  setIsPreviewOpen(false);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
              >
                <X size={15} />
                Clear
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-2 gap-4 overflow-y-auto overscroll-contain pr-2 sm:grid-cols-4">
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={pages.map((page) => page.id)}
                  strategy={rectSortingStrategy}
                >
                  {pages.map((page) => (
                    <SortablePage key={page.id} page={page} />
                  ))}
                </SortableContext>
              </DndContext>
            </div>

            {!resultBlob && (
              <button
                type="button"
                onClick={handleRearrange}
                disabled={!pdfFile || isProcessing || pages.length === 0}
                className="mt-5 w-full shrink-0 rounded-full bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isProcessing ? "Processing PDF..." : "Save new page order"}
              </button>
            )}

            {resultBlob && (
              <div className="mt-3 grid grid-cols-2 gap-3">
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

            {error && (
              <p className="mt-3 text-center text-sm text-red-500">
                {error}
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