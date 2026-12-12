"use client";

import OfficeToPdfTool from "@/components/tools/office-to-pdf-tool";

export default function PowerPointToPdfPage() {
  return (
    <OfficeToPdfTool
      kind="pptx"
      title="PowerPoint to PDF"
      description="Convert PowerPoint presentations into PDF files in seconds."
      dropTitle="Drop your presentation here"
      dropDescription="Select a PPTX or PPT presentation to convert into PDF."
      buttonLabel="Choose presentation"
      accept=".pptx,.ppt,.ppsx,.pptm,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint"
      extensions={/\.(pptx|ppt|ppsx|pptm)$/i}
      wrongFileMessage="Please select a PowerPoint presentation (.pptx or .ppt)."
      noun="presentation"
    />
  );
}
