"use client";

import OfficeToPdfTool from "@/components/tools/office-to-pdf-tool";

export default function ExcelToPdfPage() {
  return (
    <OfficeToPdfTool
      kind="xlsx"
      title="Excel to PDF"
      description="Convert Excel spreadsheets into PDF files in seconds."
      dropTitle="Drop your spreadsheet here"
      dropDescription="Select an XLSX, XLS or CSV spreadsheet to convert into PDF."
      buttonLabel="Choose spreadsheet"
      accept=".xlsx,.xls,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
      extensions={/\.(xlsx|xls|xlsm|csv)$/i}
      wrongFileMessage="Please select an Excel spreadsheet (.xlsx, .xls or .csv)."
      noun="spreadsheet"
    />
  );
}
