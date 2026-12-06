
"use client";

import { Fragment, useMemo, useState } from "react";
import { motion } from "motion/react";
import Link from "next/link";
import SiteHeader from "@/components/site-header";
import AdSlot from "@/components/ads/ad-slot";
import {
  ArrowUpRight,
  Combine,
  Scissors,
  Minimize2,
  Image,
  FileImage,
  RotateCw,
  Search,
  X,
} from "lucide-react";

const tools = [
  {
    number: "01",
    name: "Merge PDF",
    description: "Combine multiple PDF files into one organised document.",
    category: "Organize",
    icon: Combine,
    available: true,
    href: "/tools/merge",
  },
  {
    number: "02",
    name: "Split PDF",
    description: "Separate pages or extract exactly what you need.",
    category: "Organize",
    icon: Scissors,
    available: true,
    href: "/tools/split",
  },
  {
    number: "03",
    name: "Compress PDF",
    description: "Reduce document size while preserving readability.",
    category: "Optimize",
    icon: Minimize2,
    available: true,
    href: "/tools/compress",
  },
  {
    number: "04",
    name: "PDF to JPG",
    description: "Turn PDF pages into high-quality images.",
    category: "Convert",
    icon: Image,
    available: true,
    href: "/tools/pdf-to-jpg",
  },
  {
    number: "05",
    name: "JPG to PDF",
    description: "Turn your images into a single PDF document.",
    category: "Convert",
    icon: FileImage,
    available: true,
    href: "/tools/jpg-to-pdf",
  },
  {
    number: "06",
    name: "Rotate PDF",
    description: "Correct page orientation in just a few clicks.",
    category: "Organize",
    icon: RotateCw,
    available: true,
    href: undefined,
  },
];

const categories = ["All", "Organize", "Convert", "Optimize"];

export default function ToolsPage() {
  const [activeCategory, setActiveCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredTools = useMemo(() => {
    return tools.filter((tool) => {
      const matchesCategory =
        activeCategory === "All" || tool.category === activeCategory;

      const matchesSearch =
        tool.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        tool.description.toLowerCase().includes(searchQuery.toLowerCase());

      return matchesCategory && matchesSearch;
    });
  }, [activeCategory, searchQuery]);

  return (
    <>
      <SiteHeader />

      <main className="min-h-screen bg-background px-5 pb-20 pt-4 sm:px-8 sm:pt-5">
      <div className="mx-auto max-w-7xl">
        {/* Two-column introduction */}
        <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-end lg:gap-12">
          {/* Left: Introduction */}
          <div className="max-w-2xl">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              THE TOOLKIT / 001
            </p>

            <h1 className="text-5xl font-semibold leading-[1.04] tracking-[-0.055em] sm:text-6xl lg:text-[68px]">
              The right tool.
              <br />
              <span className="text-muted">For every document.</span>
            </h1>

            <p className="mt-5 max-w-xl text-base leading-8 text-muted sm:text-lg">
              Everything you need to organise, convert and optimise your
              documents. All in one place.
            </p>

            {/* Category filters */}
            <div className="mt-7 flex flex-wrap gap-2">
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => {
                    setActiveCategory(category);
                    document.getElementById("tool-results")?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  }}
                  className={`rounded-full px-4 py-2.5 text-sm font-medium transition-all ${
                    activeCategory === category
                      ? "bg-foreground text-background"
                      : "border border-border bg-surface text-muted hover:text-foreground"
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          {/* Right: Find your tool */}
          <div className="rounded-2xl border border-border bg-surface-secondary p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold tracking-tight">
                Find your tool
              </h2>

              <span className="text-xs text-muted">QUICK ACCESS</span>
            </div>

            {/* Search */}
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
              <Search size={18} className="shrink-0 text-muted" />

              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="What would you like to do?"
                aria-label="Search PDF tools"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
              />

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="text-muted hover:text-foreground"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {/* Popular tools */}
            <div className="mt-5">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
                Popular tools
              </p>

              <div className="space-y-1">
                {[
                  { name: "Merge PDF", icon: Combine },
                  { name: "Compress PDF", icon: Minimize2 },
                  { name: "PDF to JPG", icon: Image },
                ].map((item) => {
                  const Icon = item.icon;

                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => {
                        setSearchQuery(item.name);
                        setActiveCategory("All");
                        document.getElementById("tool-results")?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        });
                      }}
                      className="group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-surface"
                    >
                      <Icon size={17} className="text-muted" />

                      <span className="flex-1 text-sm font-medium">
                        {item.name}
                      </span>

                      <ArrowUpRight
                        size={15}
                        className="text-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Results heading */}
        <div
          id="tool-results"
          className="mb-3 mt-6 flex scroll-mt-24 items-center justify-between"
        >
          <h2 className="text-lg font-semibold tracking-tight">
            {activeCategory === "All" ? "All tools" : `${activeCategory} tools`}
          </h2>

          <span className="text-xs text-muted">
            {filteredTools.length} tools
          </span>
        </div>

        {/* Tool grid */}
        {filteredTools.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredTools.map((tool, index) => {
              const Icon = tool.icon;
              const card = (
                <motion.article
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: index * 0.05 }}
                  className="group flex h-full min-h-[190px] flex-col overflow-hidden rounded-2xl border border-border bg-surface p-6 transition-all duration-300 hover:-translate-y-1 hover:border-muted sm:p-7"
                >
                  <div className="flex items-start justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-secondary transition-colors group-hover:bg-primary">
                      <Icon size={21} strokeWidth={1.6} />
                    </span>

                    <span className="text-xs text-muted">{tool.number}</span>
                  </div>

                  <div className="mt-9">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">
                        {tool.category}
                      </span>

                      <ArrowUpRight
                        size={17}
                        className="text-muted transition-all group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-foreground"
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

              return (
                <Fragment key={tool.number}>
                  {/* Advertisement after the first three tools */}
                  {index === 3 && (
                    <div className="col-span-full py-5">
                      <AdSlot placement="directory" />
                    </div>
                  )}

                  {tool.href ? (
                    <Link href={tool.href} className="block h-full">
                      {card}
                    </Link>
                  ) : (
                    card
                  )}
                </Fragment>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-surface px-5 py-16 text-center">
            <p className="text-lg font-semibold">No tools found</p>
            <p className="mt-2 text-sm text-muted">
              Try another search or category.
            </p>

            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setActiveCategory("All");
              }}
              className="mt-5 text-sm font-semibold underline underline-offset-4"
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
      </main>
    </>
  );
}
