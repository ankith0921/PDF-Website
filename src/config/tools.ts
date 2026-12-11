
import {
  Combine,
  Scissors,
  Minimize2,
  Image,
  FileImage,
  RotateCw,
  Hash,
  FileText,
  FileOutput,
  Lock,
  Unlock,
  Stamp,
  Layers,
  Trash2,
  PenLine,
} from "lucide-react";

import type { LucideIcon } from "lucide-react";

export interface Tool {
  number: string;
  name: string;
  description: string;
  category: string;
  icon: LucideIcon;
  available: boolean;
  href: string;
}

export const tools: Tool[] = [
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
    href: "/tools/rotate",
  },
  {
    number: "07",
    name: "Protect PDF",
    description: "Secure your PDF with password protection and AES-256 encryption.",
    category: "Security",
    icon: Lock,
    available: true,
    href: "/tools/protect",
  },
  {
    number: "08",
    name: "Unlock PDF",
    description: "Remove password protection from PDFs using your existing password.",
    category: "Security",
    icon: Unlock,
    available: true,
    href: "/tools/unlock",
  },
  {
    number: "09",
    name: "Add Page Numbers",
    description: "Add customizable page numbers to your PDF.",
    category: "Edit",
    icon: Hash,
    available: true,
    href: "/tools/add-page-numbers",
  },
  {
    number: "10",
    name: "Word to PDF",
    description: "Convert Word documents into PDF files.",
    category: "Convert",
    icon: FileText,
    available: true,
    href: "/tools/word-to-pdf",
  },
  {
    number: "11",
    name: "PDF to Word",
    description: "Convert PDF documents into editable Word files.",
    category: "Convert",
    icon: FileOutput,
    available: true,
    href: "/tools/pdf-to-word",
  },
  {
    number: "12",
    name: "Watermark PDF",
    description: "Add text or image watermarks to your PDF pages.",
    category: "Edit",
    icon: Stamp,
    available: true,
    href: "/tools/watermark",
  },
  {
    number: "13",
    name: "Rearrange PDF Pages",
    description: "Reorder PDF pages with a simple drag-and-drop interface.",
    category: "Organize",
    icon: Layers,
    available: true,
    href: "/tools/rearrange",
  },
  {
    number: "14",
    name: "Delete PDF Pages",
    description: "Remove unwanted pages from your PDF quickly and easily.",
    category: "Organize",
    icon: Trash2,
    available: true,
    href: "/tools/delete-pages",
  },
  {
    number: "15",
    name: "Sign PDF",
    description: "Add a handwritten, typed or uploaded signature to your PDF.",
    category: "Edit",
    icon: PenLine,
    available: true,
    href: "/tools/sign",
  },
];

export const categories = [
  "All",
  "Organize",
  "Convert",
  "Optimize",
  "Edit",
  "Security",
];
