"use client";

import PdfConvertTool, {
  formatSize,
  type ConvertHelpers,
  type PdfConvertResult,
} from "@/components/tools/pdf-convert-tool";

const baseName = (name: string) => name.replace(/\.pdf$/i, "") || "converted";

export default function PdfToPowerPointPage() {
  const convert = async (
    file: File,
    { signal, onProgress }: ConvertHelpers
  ): Promise<PdfConvertResult> => {
    const { convertPdfToPptx } = await import("@/lib/pdf-to-pptx");
    const converted = await convertPdfToPptx(file, { mode: "editable", signal, onProgress });

    const notes: string[] = [];

    if (converted.pagesWithoutText === converted.slides) {
      notes.push(
        "No selectable text was found, so each slide is a picture of the page. This PDF may be a scan."
      );
    } else if (converted.pagesWithoutText > 0) {
      notes.push(
        `${converted.pagesWithoutText} ${
          converted.pagesWithoutText === 1 ? "page has" : "pages have"
        } no selectable text, so ${
          converted.pagesWithoutText === 1 ? "that slide is" : "those slides are"
        } only a picture.`
      );
    }

    return {
      blob: converted.blob,
      fileName: `${baseName(file.name)}.pptx`,
      summary:
        `${converted.slides} ${converted.slides === 1 ? "slide" : "slides"}` +
        (converted.textBoxes > 0
          ? ` · ${converted.textBoxes} text boxes`
          : "") +
        ` · ${formatSize(converted.blob.size)}`,
      notes,
    };
  };

  return (
    <PdfConvertTool
      title="PDF to PowerPoint"
      description="Turn PDF pages into PowerPoint slides with editable text. Everything happens in your browser."
      dropDescription="Select one PDF document to convert into a PowerPoint presentation."
      privacyText="The conversion runs in your browser. Nothing is uploaded. It works best on PDFs made from slides or documents with real text."
      buttonLabel="Convert to PowerPoint"
      resultTitle="PowerPoint file ready!"
      downloadLabel="Download PowerPoint file"
      preload={() => void import("@/lib/pdf-to-pptx")}
      convert={convert}
    />
  );
}