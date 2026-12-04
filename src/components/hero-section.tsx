
"use client";

import { useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowDown,
  ArrowUpRight,
  FileText,
  Image as ImageIcon,
  LockKeyhole,
  UploadCloud,
  X,
} from "lucide-react";

export default function HeroSection() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  function addFiles(selectedFiles: FileList | null) {
    if (!selectedFiles) return;

    const validFiles = Array.from(selectedFiles).filter(
      (file) =>
        file.type === "application/pdf" || file.type.startsWith("image/")
    );

    setFiles((previous) => [...previous, ...validFiles]);
  }

  function removeFile(index: number) {
    setFiles((previous) => previous.filter((_, i) => i !== index));
  }

  return (
    <section className="relative overflow-hidden px-5 pb-16 pt-8 sm:px-8 sm:pb-20 sm:pt-12">
      {/* Background detail */}
      <div className="page-grid pointer-events-none absolute inset-0 opacity-40" />

      <div className="relative mx-auto max-w-5xl">
        {/* Intro */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7 }}
          className="mx-auto max-w-3xl text-center"
        >
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5">
            <span className="h-2 w-2 rounded-full bg-primary" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
              A better way to work with documents
            </span>
          </div>

          <h1 className="text-5xl font-semibold leading-[1.06] tracking-[-0.055em] sm:text-6xl md:text-7xl">
            Your PDFs.
            <br />
            <span className="text-muted">Your way.</span>
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-sm leading-6 text-muted sm:text-base sm:leading-7">
            Everything you need to work with PDFs. Beautifully simple,
            completely free, and processed right in your browser.
          </p>
        </motion.div>

        {/* File workspace */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.2 }}
          className="mx-auto mt-9 max-w-3xl"
        >
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              addFiles(event.dataTransfer.files);
            }}
            className={`rounded-[28px] border bg-surface p-4 shadow-[0_20px_80px_-45px_rgba(0,0,0,0.2)] transition-all duration-300 sm:p-6 ${
              isDragging
                ? "border-primary bg-primary/5 scale-[1.01]"
                : "border-border"
            }`}
          >
            <div className="flex flex-col items-center text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-secondary">
                <UploadCloud size={29} strokeWidth={1.5} />
              </div>

              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                Drop your files here
              </h2>

              <p className="mt-2 text-sm text-muted">
                PDF documents and images are welcome
              </p>

              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-all hover:-translate-y-0.5 hover:bg-primary-hover"
              >
                Choose files
                <ArrowUpRight size={16} />
              </button>

              <input
                ref={inputRef}
                type="file"
                accept=".pdf,image/*"
                multiple
                hidden
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = "";
                }}
              />

              <p className="mt-4 text-xs text-muted">
                Or drag and drop files into this area
              </p>
            </div>

            {files.length > 0 && (
              <div className="mt-8 border-t border-border pt-5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold">
                    Selected files ({files.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setFiles([])}
                    className="text-xs text-muted transition-colors hover:text-foreground"
                  >
                    Clear all
                  </button>
                </div>

                <div className="space-y-2">
                  {files.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      className="flex items-center gap-3 rounded-xl bg-surface-secondary p-3"
                    >
                      {file.type === "application/pdf" ? (
                        <FileText size={20} className="shrink-0 text-primary" />
                      ) : (
                        <ImageIcon size={20} className="shrink-0 text-primary" />
                      )}

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {file.name}
                        </p>
                        <p className="text-xs text-muted">
                          {(file.size / (1024 * 1024)).toFixed(2)} MB
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeFile(index)}
                        aria-label={`Remove ${file.name}`}
                        className="rounded-full p-2 text-muted transition-colors hover:bg-surface hover:text-foreground"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))}
                </div>

                <p className="mt-4 text-xs text-muted">
                  Files are currently selected locally. PDF processing will be
                  added in a later step.
                </p>
              </div>
            )}
          </div>

          {/* Privacy note */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-xs text-muted">
            <span className="inline-flex items-center gap-2">
              <LockKeyhole size={14} />
              Browser-side processing is the goal
            </span>
            <span className="inline-flex items-center gap-2">
              <ArrowDown size={14} />
              No account required
            </span>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
