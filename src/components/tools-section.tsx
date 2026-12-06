
"use client";

import { motion } from "motion/react";
import Link from "next/link";
import {
  Combine,
  Scissors,
  Minimize2,
  Image,
  FileImage,
  RotateCw,
  ArrowUpRight,
} from "lucide-react";

const tools = [
  {
    number: "01",
    name: "Merge PDF",
    description: "Combine multiple PDF files into one organised document.",
    icon: Combine,
    category: "ORGANIZE",
    href: "/tools/merge",
  },
  {
    number: "02",
    name: "Split PDF",
    description: "Separate pages or extract exactly what you need.",
    icon: Scissors,
    category: "ORGANIZE",
    href: "/tools/split",
  },
  {
    number: "03",
    name: "Compress PDF",
    description: "Reduce document size while preserving readability.",
    icon: Minimize2,
    category: "OPTIMIZE",
    href: "/tools/compress",
  },
  {
    number: "04",
    name: "PDF to JPG",
    description: "Turn PDF pages into high-quality images.",
    icon: Image,
    category: "CONVERT",
    href: "/tools/pdf-to-jpg",
  },
  {
    number: "05",
    name: "JPG to PDF",
    description: "Turn your images into a single PDF document.",
    icon: FileImage,
    category: "CONVERT",
    href: "/tools/jpg-to-pdf",
  },
  {
    number: "06",
    name: "Rotate PDF",
    description: "Correct page orientation in just a few clicks.",
    icon: RotateCw,
    category: "ORGANIZE",
  },
];

export default function ToolsSection() {
  return (
    <section id="tools" className="px-5 py-24 sm:px-8 sm:py-32">
      <div className="mx-auto max-w-7xl">
        {/* Section heading */}
        <div className="mb-12 flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <p className="mb-4 text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              THE TOOLKIT / 001
            </p>

            <h2 className="max-w-xl text-3xl font-semibold tracking-[-0.04em] sm:text-4xl md:text-5xl">
              Everything you need.
              <br />
              <span className="text-muted">Nothing you don't.</span>
            </h2>
          </div>

          <p className="max-w-sm text-sm leading-6 text-muted">
            Simple tools for everyday document tasks. No complicated
            workflows, no unnecessary steps.
          </p>
        </div>

        {/* Tool cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool, index) => {
            const Icon = tool.icon;

            return (
              <motion.article
                key={tool.number}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  duration: 0.45,
                  delay: index * 0.07,
                }}
                className="group relative flex min-h-[220px] flex-col overflow-hidden rounded-2xl border border-border bg-surface p-6 transition-all duration-300 hover:-translate-y-1 hover:border-muted sm:p-7"
              >
                {tool.href ? (
                  <Link
                    href={tool.href}
                    aria-label={`Open ${tool.name}`}
                    className="absolute inset-0 z-10 rounded-2xl"
                  />
                ) : null}

                <div className="flex items-start justify-between">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-secondary transition-colors duration-300 group-hover:bg-primary">
                    <Icon size={21} strokeWidth={1.6} />
                  </span>

                  <span className="text-xs font-medium text-muted">
                    {tool.number}
                  </span>
                </div>

                <div className="mt-10">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10px] font-semibold tracking-[0.15em] text-muted">
                      {tool.category}
                    </span>

                    <ArrowUpRight
                      size={17}
                      className="text-muted transition-all duration-300 group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-foreground"
                    />
                  </div>

                  <h3 className="text-lg font-semibold tracking-tight">
                    {tool.name}
                  </h3>

                  <p className="mt-2 max-w-xs text-sm leading-6 text-muted">
                    {tool.description}
                  </p>
                </div>
              </motion.article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
