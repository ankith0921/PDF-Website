
"use client";

import { motion } from "motion/react";
import {
  ArrowDown,
  LockKeyhole,
} from "lucide-react";
import { useState } from "react";
import FileDropzone from "@/components/upload/file-dropzone";
import { useRouter } from "next/navigation";

export default function HeroSection() {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);

  function addFiles(selectedFiles: FileList) {
    const validFiles = Array.from(selectedFiles).filter(
      (file) =>
        file.type === "application/pdf" ||
        file.type.startsWith("image/")
    );

    setFiles((previous) => [...previous, ...validFiles]);
  }

  return (
    <section className="relative overflow-hidden px-5 pb-16 pt-8 sm:px-8 sm:pb-20 sm:pt-12">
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
              A better way to work with files
            </span>
          </div>

          <h1 className="text-5xl font-semibold leading-[1.06] tracking-[-0.055em] sm:text-6xl md:text-7xl">
            Your File.
            <br />
            <span className="text-muted">Your Device.</span>
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-sm leading-6 text-muted sm:text-base sm:leading-7">
            Everything you need to work with files. Beautifully simple,
            completely free, and processed right in your browser.
          </p>
        </motion.div>

        {/* Shared upload workspace */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.2 }}
          className="mx-auto mt-9 max-w-3xl"
        >
          <FileDropzone
            accept=".pdf,application/pdf,image/*"
            multiple
            title="Drop your files here"
            description="PDF documents and images are welcome"
            buttonLabel="Choose files"
            helperText="Or drag and drop files into this area"
            onFilesSelected={addFiles}
          />

          {/* Selected files */}
          {files.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-5 rounded-2xl border border-border bg-surface p-5"
            >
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
                  <motion.div
                    key={`${file.name}-${index}`}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    className="flex items-center gap-3 rounded-xl bg-surface-secondary p-3"
                  >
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
                      onClick={() =>
                        setFiles((previous) =>
                          previous.filter((_, i) => i !== index)
                        )
                      }
                      aria-label={`Remove ${file.name}`}
                      className="rounded-full px-3 py-2 text-xs text-muted transition-colors hover:bg-surface hover:text-foreground"
                    >
                      Remove
                    </button>
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}

          {/* Privacy note */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-xs text-muted">
            <span className="inline-flex items-center gap-2">
              <LockKeyhole size={14} />
              Browser-side processing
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
