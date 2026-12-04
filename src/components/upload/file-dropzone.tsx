
"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, FileUp, UploadCloud } from "lucide-react";

interface FileDropzoneProps {
  onFilesSelected: (files: FileList) => void;
  accept?: string;
  multiple?: boolean;
  title?: string;
  description?: string;
  buttonLabel?: string;
  helperText?: string;
}

export default function FileDropzone({
  onFilesSelected,
  accept = ".pdf,application/pdf",
  multiple = true,
  title = "Drop your files here",
  description = "Select files from your device or drag them here.",
  buttonLabel = "Choose files",
  helperText = "Your files stay on your device.",
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (selectedFiles: FileList | null) => {
    if (!selectedFiles || selectedFiles.length === 0) return;
    onFilesSelected(selectedFiles);
  };

  return (
    <motion.section
      layout
      onDragEnter={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsDragging(false);
        handleFiles(event.dataTransfer.files);
      }}
      animate={{
        scale: isDragging ? 1.015 : 1,
        borderColor: isDragging
          ? "var(--primary)"
          : "var(--border)",
      }}
      transition={{ duration: 0.25 }}
      className="rounded-3xl border-2 border-dashed bg-surface p-8 text-center transition-colors sm:p-12"
    >
      <motion.div
        animate={{
          y: isDragging ? -7 : [0, -4, 0],
          rotate: isDragging ? -8 : 0,
          scale: isDragging ? 1.12 : 1,
        }}
        transition={
          isDragging
            ? { duration: 0.2 }
            : { duration: 2.5, repeat: Infinity, ease: "easeInOut" }
        }
        className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-secondary"
      >
        {isDragging ? (
          <FileUp size={28} strokeWidth={1.6} />
        ) : (
          <UploadCloud size={28} strokeWidth={1.6} />
        )}
      </motion.div>

      <AnimatePresence mode="wait">
        <motion.div
          key={isDragging ? "dragging" : "idle"}
          initial={{ opacity: 0, y: 7 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -7 }}
          transition={{ duration: 0.18 }}
        >
          <h2 className="mt-5 text-lg font-semibold">
            {isDragging ? "Drop your files here" : title}
          </h2>

          <p className="mt-2 text-sm text-muted">
            {isDragging ? "Release to add your files" : description}
          </p>
        </motion.div>
      </AnimatePresence>

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="mt-6 inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition-all hover:-translate-y-0.5 hover:bg-primary-hover"
      >
        {buttonLabel}
        <ArrowUpRight size={16} />
      </button>

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(event) => {
          handleFiles(event.target.files);
          event.target.value = "";
        }}
      />

      <p className="mt-4 text-xs text-muted">{helperText}</p>
    </motion.section>
  );
}
