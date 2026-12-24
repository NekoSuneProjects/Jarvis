import fs from "node:fs/promises";
import path from "node:path";
import type ExcelJS from "exceljs";
import JSZip from "jszip";
// Heavy libraries load on first use, so the Core starts faster.

export async function readPdf(file: string): Promise<{ text: string; pages: number }> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(await fs.readFile(file)) });
  try {
    const result = await parser.getText();
    return {
      text: result.pages.map((page) => page.text).join("\n\n"),
      pages: result.total
    };
  } finally {
    await parser.destroy();
  }
}

export async function readDocx(file: string): Promise<string> {
  const mammoth = (await import("mammoth")).default;
  return (await mammoth.extractRawText({ path: file })).value;
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export async function readPptx(file: string): Promise<Array<{ slide: number; text: string }>> {
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const slides = Object.keys(zip.files)
    .map((name) => ({ name, slide: Number(name.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]) }))
    .filter((item) => Number.isInteger(item.slide))
    .sort((a, b) => a.slide - b.slide);

  return Promise.all(
    slides.map(async ({ name, slide }) => {
      const xml = await zip.file(name)!.async("string");
      const paragraphs = [...xml.matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)].map((match) =>
        [...match[1].matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)]
          .map((run) => decodeXml(run[1]))
          .join("")
      );
      return { slide, text: paragraphs.filter(Boolean).join("\n") };
    })
  );
}

export async function readDocumentText(file: string): Promise<string> {
  switch (path.extname(file).toLowerCase()) {
    case ".pdf":
      return (await readPdf(file)).text;
    case ".docx":
      return readDocx(file);
    case ".pptx":
      return (await readPptx(file)).map((item) => item.text).join("\n\n");
    default:
      throw new Error("Only PDF, DOCX and PPTX files can be searched");
  }
}

async function openWorkbook(file: string) {
  const { Workbook } = (await import("exceljs")).default;
  const workbook = new Workbook();
  await workbook.xlsx.readFile(file);
  return workbook;
}

function findSheet(workbook: ExcelJS.Workbook, name?: string) {
  const sheet = name ? workbook.getWorksheet(name) : workbook.worksheets[0];
  if (!sheet) throw new Error(name ? `Worksheet not found: ${name}` : "Workbook has no worksheets");
  return sheet;
}

export async function readXlsx(file: string, sheetName: string | undefined, maxRows: number) {
  const workbook = await openWorkbook(file);
  const sheet = findSheet(workbook, sheetName);
  const cells: Array<{ cell: string; value: unknown; formula?: string }> = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > maxRows) return;
    row.eachCell((cell) => {
      cells.push({
        cell: cell.address,
        value: cell.formula ? cell.result ?? null : cell.value instanceof Date ? cell.value : cell.text,
        ...(cell.formula ? { formula: cell.formula } : {})
      });
    });
  });

  return {
    sheets: workbook.worksheets.map((item) => item.name),
    sheet: sheet.name,
    rowCount: sheet.rowCount,
    truncated: sheet.rowCount > maxRows,
    cells
  };
}

export interface CellEdit {
  cell: string;
  value?: string | number | boolean | null;
  formula?: string;
}

export async function editXlsx(file: string, sheetName: string | undefined, edits: CellEdit[]) {
  const workbook = await openWorkbook(file);
  const sheet = findSheet(workbook, sheetName);

  for (const edit of edits) {
    sheet.getCell(edit.cell).value =
      edit.formula !== undefined
        ? { formula: edit.formula.replace(/^=/, "") }
        : edit.value ?? null;
  }

  // Cached results may now be wrong, so make Excel recalculate when it opens the file.
  workbook.calcProperties.fullCalcOnLoad = true;
  await workbook.xlsx.writeFile(file);
  return { sheet: sheet.name, updated: edits.map((edit) => edit.cell) };
}
