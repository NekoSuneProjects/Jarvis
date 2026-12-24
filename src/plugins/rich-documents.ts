import fs from "node:fs/promises";
import path from "node:path";
// pdf-lib, docx and exceljs load on first use, so the Core starts faster.
import type { PDFFont, PDFPage } from "pdf-lib";
import type { Paragraph, Table } from "docx";
import JSZip from "jszip";
import { z } from "zod";
import { workspacePath } from "../utils/workspace-path.js";
import { readDocumentText, readPdf } from "./document-readers.js";
import { htmlToText } from "./file-formats.js";
import { defineTool, type JarvisTool } from "./plugin-registry.js";

// ---------------------------------------------------------------- blocks

export const blockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), text: z.string(), level: z.number().int().min(1).max(3).default(1) }),
  z.object({ type: z.literal("paragraph"), text: z.string() }),
  z.object({ type: z.literal("bullets"), items: z.array(z.string()).min(1), numbered: z.boolean().default(false) }),
  z.object({
    type: z.literal("table"),
    rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).min(1),
    header: z.boolean().default(true).describe("Show the first row as a header")
  }),
  z.object({
    type: z.literal("image"),
    path: z.string().min(1).describe("A PNG or JPEG in the workspace"),
    width: z.number().min(20).max(1000).optional().describe("Width in points (72 per inch)"),
    caption: z.string().optional()
  }),
  z.object({ type: z.literal("pageBreak") })
]);
export type Block = z.output<typeof blockSchema>;

const cellText = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** A small Markdown reader: headings, paragraphs, lists, tables, images and page breaks. */
export function parseMarkdown(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const inline = (text: string) =>
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(\*|_)(.+?)\1/g, "$2")
      .replace(/`([^`]+)`/g, "$1")
      .trim();
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: inline(paragraph.join(" ")) });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    if (/^```/.test(trimmed)) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i]);
      blocks.push({ type: "paragraph", text: code.join("\n") });
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      blocks.push({ type: "heading", text: inline(heading[2]), level: Math.min(heading[1].length, 3) });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) || /^<div style="page-break/.test(trimmed)) {
      flush();
      blocks.push({ type: "pageBreak" });
      continue;
    }
    const image = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    if (image) {
      flush();
      blocks.push({ type: "image", path: image[2], ...(image[1] ? { caption: image[1] } : {}) });
      continue;
    }
    if (/^\|.*\|$/.test(trimmed)) {
      flush();
      const rows: string[][] = [];
      let header = false;
      for (; i < lines.length && /^\|.*\|$/.test(lines[i].trim()); i++) {
        const cells = lines[i].trim().slice(1, -1).split("|").map((cell) => inline(cell));
        if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) header = rows.length === 1;
        else rows.push(cells);
      }
      i--;
      blocks.push({ type: "table", rows, header });
      continue;
    }
    const bullet = trimmed.match(/^([-*+]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      flush();
      const numbered = /\d/.test(bullet[1]);
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const item = lines[i].trim().match(/^([-*+]|\d+[.)])\s+(.*)$/);
        if (!item) break;
        items.push(inline(item[2]));
      }
      i--;
      blocks.push({ type: "bullets", items, numbered });
      continue;
    }
    paragraph.push(trimmed);
  }
  flush();
  return blocks;
}

export function blocksToMarkdown(blocks: Block[], title?: string): string {
  const parts: string[] = title ? [`# ${title}`] : [];
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        parts.push(`${"#".repeat(block.level + (title ? 1 : 0))} ${block.text}`);
        break;
      case "paragraph":
        parts.push(block.text);
        break;
      case "bullets":
        parts.push(block.items.map((item, index) => `${block.numbered ? `${index + 1}.` : "-"} ${item}`).join("\n"));
        break;
      case "table": {
        const rows = block.rows.map((row) => `| ${row.map((cell) => cellText(cell).replace(/\|/g, "\\|")).join(" | ")} |`);
        if (block.header && rows.length) rows.splice(1, 0, `| ${block.rows[0].map(() => "---").join(" | ")} |`);
        parts.push(rows.join("\n"));
        break;
      }
      case "image":
        parts.push(`![${block.caption ?? ""}](${block.path})`);
        break;
      case "pageBreak":
        parts.push("---");
        break;
    }
  }
  return parts.join("\n\n") + "\n";
}

/** Width and height of a PNG or JPEG, and which it is. */
export function imageInfo(data: Buffer): { type: "png" | "jpg"; width: number; height: number } {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { type: "png", width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2;
    while (offset < data.length) {
      if (data[offset] !== 0xff) break;
      const marker = data[offset + 1];
      const length = data.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: "jpg", height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
      }
      offset += 2 + length;
    }
  }
  throw new Error("Images must be PNG or JPEG");
}

async function loadImage(file: string) {
  const data = await fs.readFile(workspacePath(file));
  return { data, ...imageInfo(data) };
}

// ---------------------------------------------------------------- PDF

/** The standard PDF fonts only cover Latin-1; swap the common typographic characters, drop the rest. */
export function pdfSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "\u00B7")
    .replace(/\t/g, "    ")
    .replace(/[^\n\x20-\x7E\xA0-\xFF]/g, "?");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const raw of pdfSafe(text).split("\n")) {
    let line = "";
    for (const word of raw.split(/ +/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // A word longer than the line is broken where it must be.
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

export async function renderPdf(file: string, blocks: Block[], title?: string) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  if (title) pdf.setTitle(pdfSafe(title));
  pdf.setCreator("NekoSune Jarvis");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [pageWidth, pageHeight, margin] = [595.28, 841.89, 50];
  const width = pageWidth - margin * 2;
  let page: PDFPage = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;
  const newPage = () => {
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
  };
  const room = (height: number) => {
    if (y - height < margin) newPage();
  };
  const text = (value: string, size: number, options: { font?: PDFFont; indent?: number; after?: number; prefix?: string } = {}) => {
    const useFont = options.font ?? font;
    const indent = options.indent ?? 0;
    const lines = wrap(value, useFont, size, width - indent);
    lines.forEach((line, index) => {
      room(size * 1.35);
      if (index === 0 && options.prefix) page.drawText(options.prefix, { x: margin + indent - 14, y: y - size, size, font: useFont });
      page.drawText(line, { x: margin + indent, y: y - size, size, font: useFont, color: rgb(0.1, 0.1, 0.12) });
      y -= size * 1.35;
    });
    y -= options.after ?? size * 0.6;
  };

  if (title) text(title, 22, { font: bold, after: 14 });
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        room(40);
        y -= 6;
        text(block.text, [0, 17, 14, 12][block.level], { font: bold, after: 6 });
        break;
      case "paragraph":
        text(block.text, 11);
        break;
      case "bullets":
        block.items.forEach((item, index) => text(item, 11, { indent: 18, after: 3, prefix: block.numbered ? `${index + 1}.` : "\u00B7" }));
        y -= 6;
        break;
      case "table": {
        const columns = Math.max(...block.rows.map((row) => row.length));
        const cellWidth = width / columns;
        const size = columns > 5 ? 8 : 10;
        for (const [rowIndex, row] of block.rows.entries()) {
          const isHeader = block.header && rowIndex === 0;
          const cellFont = isHeader ? bold : font;
          const wrapped = Array.from({ length: columns }, (_, column) => wrap(cellText(row[column]), cellFont, size, cellWidth - 8));
          const height = Math.max(...wrapped.map((lines) => lines.length)) * size * 1.3 + 8;
          room(height);
          for (let column = 0; column < columns; column++) {
            const x = margin + column * cellWidth;
            page.drawRectangle({
              x,
              y: y - height,
              width: cellWidth,
              height,
              borderColor: rgb(0.6, 0.6, 0.65),
              borderWidth: 0.6,
              ...(isHeader ? { color: rgb(0.9, 0.91, 0.94) } : {})
            });
            wrapped[column].forEach((line, index) =>
              page.drawText(line, { x: x + 4, y: y - 4 - size - index * size * 1.3, size, font: cellFont, color: rgb(0.1, 0.1, 0.12) })
            );
          }
          y -= height;
        }
        y -= 12;
        break;
      }
      case "image": {
        const image = await loadImage(block.path);
        const embedded = image.type === "png" ? await pdf.embedPng(image.data) : await pdf.embedJpg(image.data);
        let drawWidth = Math.min(block.width ?? image.width * 0.75, width);
        let drawHeight = (drawWidth / image.width) * image.height;
        const maxHeight = pageHeight - margin * 2 - 30;
        if (drawHeight > maxHeight) {
          drawWidth *= maxHeight / drawHeight;
          drawHeight = maxHeight;
        }
        room(drawHeight + (block.caption ? 20 : 8));
        page.drawImage(embedded, { x: margin + (width - drawWidth) / 2, y: y - drawHeight, width: drawWidth, height: drawHeight });
        y -= drawHeight + 6;
        if (block.caption) text(block.caption, 9, { font, after: 10 });
        else y -= 8;
        break;
      }
      case "pageBreak":
        newPage();
        break;
    }
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, await pdf.save());
  return { ok: true, path: file, pages: pdf.getPageCount() };
}

// ---------------------------------------------------------------- DOCX

export async function renderDocx(file: string, blocks: Block[], title?: string) {
  const { BorderStyle, Document, HeadingLevel, ImageRun, Packer, PageBreak, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } = await import("docx");
  const children: Array<Paragraph | Table> = [];
  if (title) children.push(new Paragraph({ text: title, heading: HeadingLevel.TITLE }));
  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  const border = { style: BorderStyle.SINGLE, size: 4, color: "999999" };
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        children.push(new Paragraph({ text: block.text, heading: headings[block.level] }));
        break;
      case "paragraph":
        children.push(new Paragraph({ children: block.text.split("\n").map((line, index) => new TextRun({ text: line, break: index ? 1 : 0 })) }));
        break;
      case "bullets":
        block.items.forEach((item, index) =>
          children.push(block.numbered ? new Paragraph({ text: `${index + 1}. ${item}`, indent: { left: 360 } }) : new Paragraph({ text: item, bullet: { level: 0 } }))
        );
        break;
      case "table": {
        const columns = Math.max(...block.rows.map((row) => row.length));
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: block.rows.map(
              (row, rowIndex) =>
                new TableRow({
                  tableHeader: block.header && rowIndex === 0,
                  children: Array.from(
                    { length: columns },
                    (_, column) =>
                      new TableCell({
                        borders: { top: border, bottom: border, left: border, right: border },
                        ...(block.header && rowIndex === 0 ? { shading: { fill: "E5E7EB" } } : {}),
                        children: [new Paragraph({ children: [new TextRun({ text: cellText(row[column]), bold: block.header && rowIndex === 0 })] })]
                      })
                  )
                })
            )
          })
        );
        children.push(new Paragraph({ text: "" }));
        break;
      }
      case "image": {
        const image = await loadImage(block.path);
        const widthPx = Math.min(((block.width ?? image.width * 0.75) / 72) * 96, 600);
        children.push(
          new Paragraph({
            children: [new ImageRun({ type: image.type, data: image.data, transformation: { width: Math.round(widthPx), height: Math.round((widthPx / image.width) * image.height) } })]
          })
        );
        if (block.caption) children.push(new Paragraph({ children: [new TextRun({ text: block.caption, italics: true, size: 18 })] }));
        break;
      }
      case "pageBreak":
        children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
    }
  }
  const doc = new Document({ creator: "NekoSune Jarvis", ...(title ? { title } : {}), sections: [{ children }] });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, await Packer.toBuffer(doc));
  return { ok: true, path: file };
}

// ---------------------------------------------------------------- editing Office XML

const escapeXml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const decodeXml = (value: string) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");

/**
 * Replaces text in Office XML paragraphs. Word and PowerPoint split text into runs, so a
 * phrase may cross runs: then the paragraph's text is put into its first run.
 */
export function replaceInParagraphs(xml: string, paragraphTag: "w:p" | "a:p", textTag: "w:t" | "a:t", find: string, replace: string, matchCase = true) {
  let count = 0;
  const flags = matchCase ? "g" : "gi";
  const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
  const paragraphs = new RegExp(`<${paragraphTag}(?=[\\s>])[^>]*>[\\s\\S]*?</${paragraphTag}>`, "g");
  const runs = new RegExp(`(<${textTag}(?:\\s[^>]*)?>)([\\s\\S]*?)(</${textTag}>)`, "g");
  const result = xml.replace(paragraphs, (paragraph) => {
    const texts = [...paragraph.matchAll(runs)].map((match) => decodeXml(match[2]));
    const joined = texts.join("");
    const total = (joined.match(pattern) ?? []).length;
    if (!total) return paragraph;
    count += total;
    const inRuns = texts.reduce((sum, text) => sum + (text.match(pattern) ?? []).length, 0);
    if (inRuns === total) {
      return paragraph.replace(runs, (_, open, inner, close) => `${open}${escapeXml(decodeXml(inner).replace(pattern, replace))}${close}`);
    }
    let first = true;
    return paragraph.replace(runs, (_, open: string, _inner, close) => {
      const start = textTag === "w:t" && !/xml:space/.test(open) ? open.replace(/>$/, ' xml:space="preserve">') : open;
      const value = first ? escapeXml(joined.replace(pattern, replace)) : "";
      first = false;
      return `${start}${value}${close}`;
    });
  });
  return { xml: result, count };
}

/** Word XML for blocks appended to an existing document. Images need documents.docx.build. */
export function blocksToWordXml(blocks: Block[]): string {
  const run = (text: string, props = "") =>
    `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  const paragraph = (content: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${content}</w:p>`;
  return blocks
    .map((block) => {
      switch (block.type) {
        case "heading":
          return paragraph(run(block.text, `<w:b/><w:sz w:val="${[0, 32, 28, 24][block.level]}"/>`), `Heading${block.level}`);
        case "paragraph":
          return paragraph(run(block.text));
        case "bullets":
          return block.items.map((item, index) => paragraph(run(`${block.numbered ? `${index + 1}.` : "\u2022"} ${item}`))).join("");
        case "table": {
          const border = '<w:top w:val="single" w:sz="4" w:color="999999"/><w:left w:val="single" w:sz="4" w:color="999999"/><w:bottom w:val="single" w:sz="4" w:color="999999"/><w:right w:val="single" w:sz="4" w:color="999999"/><w:insideH w:val="single" w:sz="4" w:color="999999"/><w:insideV w:val="single" w:sz="4" w:color="999999"/>';
          const rows = block.rows
            .map((row, index) => `<w:tr>${row.map((cell) => `<w:tc><w:p>${run(cellText(cell), block.header && index === 0 ? "<w:b/>" : "")}</w:p></w:tc>`).join("")}</w:tr>`)
            .join("");
          return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${rows}</w:tbl>${paragraph("")}`;
        }
        case "pageBreak":
          return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
        case "image":
          throw new Error("Images can only be added when building a document (documents.docx.build)");
      }
    })
    .join("");
}

export async function editDocx(file: string, replacements: Array<{ find: string; replace: string; matchCase?: boolean }>, append: Block[] = []) {
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const entry = zip.file("word/document.xml");
  if (!entry) throw new Error("That is not a Word document");
  let xml = await entry.async("string");
  const counts = replacements.map((item) => {
    const result = replaceInParagraphs(xml, "w:p", "w:t", item.find, item.replace, item.matchCase ?? true);
    xml = result.xml;
    return { find: item.find, replaced: result.count };
  });
  if (append.length) {
    const added = blocksToWordXml(append);
    const sections = xml.lastIndexOf("<w:sectPr");
    const end = xml.lastIndexOf("</w:body>");
    const at = sections > -1 && sections < end ? sections : end;
    xml = xml.slice(0, at) + added + xml.slice(at);
  }
  zip.file("word/document.xml", xml);
  await fs.writeFile(file, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  return { ok: true, path: file, replacements: counts, appended: append.length };
}

export async function editPptx(file: string, replacements: Array<{ find: string; replace: string; matchCase?: boolean }>) {
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const slides = Object.keys(zip.files).filter((name) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(name));
  if (!slides.length) throw new Error("That is not a PowerPoint file");
  const totals = new Map<string, number>();
  for (const name of slides) {
    let xml = await zip.file(name)!.async("string");
    for (const item of replacements) {
      const result = replaceInParagraphs(xml, "a:p", "a:t", item.find, item.replace, item.matchCase ?? true);
      xml = result.xml;
      totals.set(item.find, (totals.get(item.find) ?? 0) + result.count);
    }
    zip.file(name, xml);
  }
  await fs.writeFile(file, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  return { ok: true, path: file, replacements: [...totals].map(([find, replaced]) => ({ find, replaced })) };
}

// ---------------------------------------------------------------- PowerPoint

export const PPTX_THEMES = {
  light: { background: "FFFFFF", title: "1F2937", text: "374151", accent: "2563EB", font: "Calibri" },
  dark: { background: "111827", title: "F9FAFB", text: "D1D5DB", accent: "60A5FA", font: "Calibri" },
  ocean: { background: "0B3954", title: "FFFFFF", text: "E0F2FE", accent: "38BDF8", font: "Segoe UI" },
  forest: { background: "F0FDF4", title: "14532D", text: "166534", accent: "16A34A", font: "Georgia" },
  sunset: { background: "FFF7ED", title: "7C2D12", text: "9A3412", accent: "EA580C", font: "Trebuchet MS" }
} as const;

const colour = z.string().regex(/^#?[0-9a-fA-F]{6}$/, "Use a hex colour such as 2563EB");

export const pptxThemeSchema = z.union([
  z.enum(Object.keys(PPTX_THEMES) as [keyof typeof PPTX_THEMES, ...Array<keyof typeof PPTX_THEMES>]),
  z.object({ background: colour.optional(), title: colour.optional(), text: colour.optional(), accent: colour.optional(), font: z.string().optional() })
]);

export const slideSchema = z.object({
  title: z.string().min(1),
  bullets: z.array(z.string()).default([]),
  image: z.object({ path: z.string().min(1), caption: z.string().optional() }).optional(),
  chart: z
    .object({
      type: z.enum(["bar", "line", "pie", "doughnut", "area"]).default("bar"),
      labels: z.array(z.string()).min(1),
      series: z.array(z.object({ name: z.string(), values: z.array(z.number()) })).min(1),
      title: z.string().optional()
    })
    .optional(),
  table: z.array(z.array(z.union([z.string(), z.number()]))).optional(),
  notes: z.string().optional()
});

export async function buildPptx(file: string, title: string, slides: Array<z.output<typeof slideSchema>>, themeInput: z.output<typeof pptxThemeSchema> = "light", subtitle?: string) {
  const module = await import("pptxgenjs");
  const PptxCtor: any = (module as any).default ?? module;
  const pptx = new PptxCtor();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "NekoSune Jarvis";
  pptx.title = title;
  const theme = typeof themeInput === "string" ? PPTX_THEMES[themeInput] : { ...PPTX_THEMES.light, ...themeInput };
  const hex = (value: string) => value.replace(/^#/, "").toUpperCase();
  const [background, titleColour, textColour, accent] = [theme.background, theme.title, theme.text, theme.accent].map(hex);
  pptx.theme = { headFontFace: theme.font, bodyFontFace: theme.font };

  const cover = pptx.addSlide();
  cover.background = { color: background };
  cover.addShape(pptx.ShapeType.rect, { x: 0, y: 6.9, w: 13.33, h: 0.6, fill: { color: accent } });
  cover.addText(title, { x: 0.8, y: 2.3, w: 11.7, h: 1.4, fontSize: 40, bold: true, color: titleColour, fontFace: theme.font });
  if (subtitle) cover.addText(subtitle, { x: 0.8, y: 3.7, w: 11.7, h: 0.8, fontSize: 20, color: textColour, fontFace: theme.font });

  for (const item of slides) {
    const slide = pptx.addSlide();
    slide.background = { color: background };
    slide.addShape(pptx.ShapeType.rect, { x: 0.6, y: 1.15, w: 1.2, h: 0.06, fill: { color: accent } });
    slide.addText(item.title, { x: 0.6, y: 0.4, w: 12.1, h: 0.7, fontSize: 28, bold: true, color: titleColour, fontFace: theme.font });
    const visual = item.image || item.chart || item.table;
    const textWidth = visual && item.bullets.length ? 5.8 : 11.9;
    if (item.bullets.length) {
      slide.addText(
        item.bullets.map((text) => ({ text, options: { bullet: { indent: 18 } } })),
        { x: 0.7, y: 1.5, w: textWidth, h: 5.1, fontSize: 20, color: textColour, fontFace: theme.font, breakLine: true, valign: "top" }
      );
    }
    const area = item.bullets.length ? { x: 6.8, y: 1.5, w: 5.9, h: 5.1 } : { x: 0.9, y: 1.5, w: 11.5, h: 5.2 };
    if (item.image) {
      const image = await loadImage(item.image.path);
      const scale = Math.min(area.w / image.width, (area.h - (item.image.caption ? 0.4 : 0)) / image.height);
      const [w, h] = [image.width * scale, image.height * scale];
      slide.addImage({ data: `image/${image.type === "png" ? "png" : "jpeg"};base64,${image.data.toString("base64")}`, x: area.x + (area.w - w) / 2, y: area.y, w, h });
      if (item.image.caption) slide.addText(item.image.caption, { x: area.x, y: area.y + h + 0.05, w: area.w, h: 0.35, fontSize: 12, italic: true, color: textColour, align: "center" });
    } else if (item.chart) {
      const types: Record<string, string> = { bar: pptx.ChartType.bar, line: pptx.ChartType.line, pie: pptx.ChartType.pie, doughnut: pptx.ChartType.doughnut, area: pptx.ChartType.area };
      slide.addChart(
        types[item.chart.type],
        item.chart.series.map((series) => ({ name: series.name, labels: item.chart!.labels, values: series.values })),
        {
          ...area,
          showLegend: item.chart.series.length > 1 || ["pie", "doughnut"].includes(item.chart.type),
          legendPos: "b",
          showTitle: Boolean(item.chart.title),
          ...(item.chart.title ? { title: item.chart.title, titleColor: textColour } : {}),
          catAxisLabelColor: textColour,
          valAxisLabelColor: textColour,
          legendColor: textColour,
          chartColors: [accent, "F59E0B", "10B981", "EF4444", "8B5CF6", "EC4899"]
        }
      );
    } else if (item.table) {
      slide.addTable(
        item.table.map((row, index) => row.map((cell) => ({ text: String(cell), options: index === 0 ? { bold: true, fill: { color: accent }, color: "FFFFFF" } : { color: textColour } }))),
        { ...area, fontSize: 14, border: { type: "solid", pt: 0.5, color: "999999" } }
      );
    }
    if (item.notes) slide.addNotes(item.notes);
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await pptx.writeFile({ fileName: file });
  return { ok: true, path: file, slides: slides.length + 1 };
}

// ---------------------------------------------------------------- Excel tables

export async function addXlsxTable(file: string, options: { sheet: string; name?: string; header: string[]; rows: unknown[][]; style: string; at: string; totals: boolean }) {
  const { Workbook } = (await import("exceljs")).default;
  const workbook = new Workbook();
  const exists = await fs.stat(file).then(() => true, () => false);
  if (exists) await workbook.xlsx.readFile(file);
  const sheet = workbook.getWorksheet(options.sheet) ?? workbook.addWorksheet(options.sheet);
  const name = (options.name ?? `Table${Date.now() % 100000}`).replace(/[^\w]/g, "_").replace(/^(\d)/, "_$1");
  const numeric = options.header.map((_, column) => options.rows.length > 0 && options.rows.every((row) => typeof row[column] === "number"));
  sheet.addTable({
    name,
    ref: options.at,
    headerRow: true,
    totalsRow: options.totals,
    style: { theme: options.style as any, showRowStripes: true },
    columns: options.header.map((header, column) => ({
      name: header,
      filterButton: true,
      ...(options.totals ? (numeric[column] ? { totalsRowFunction: "sum" as const } : column === 0 ? { totalsRowLabel: "Total" } : {}) : {})
    })),
    rows: options.rows.map((row) => options.header.map((_, column) => row[column] ?? null))
  });
  const start = sheet.getCell(options.at);
  options.header.forEach((header, column) => {
    const width = Math.max(header.length, ...options.rows.map((row) => cellText(row[column]).length));
    sheet.getColumn(Number(start.col) + column).width = Math.min(Math.max(width + 2, 8), 60);
  });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await workbook.xlsx.writeFile(file);
  return { ok: true, path: file, sheet: options.sheet, table: name, rows: options.rows.length };
}

// ---------------------------------------------------------------- tools

/** The text of a document to convert: Markdown keeps its structure, others become paragraphs. */
async function sourceBlocks(file: string): Promise<{ blocks: Block[]; title?: string }> {
  const extension = path.extname(file).toLowerCase();
  if (extension === ".md" || extension === ".markdown") {
    const blocks = parseMarkdown(await fs.readFile(file, "utf8"));
    const first = blocks[0];
    if (first?.type === "heading" && first.level === 1) return { title: first.text, blocks: blocks.slice(1) };
    return { blocks };
  }
  const text =
    extension === ".html" || extension === ".htm"
      ? htmlToText(await fs.readFile(file, "utf8")).text
      : extension === ".txt" || extension === ".log" || extension === ".csv"
        ? await fs.readFile(file, "utf8")
        : await readDocumentText(file);
  return { blocks: text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean).map((part) => ({ type: "paragraph" as const, text: part })) };
}

const replacements = z
  .array(z.object({ find: z.string().min(1), replace: z.string(), matchCase: z.boolean().default(true) }))
  .default([]);

export function richDocumentTools(summarise?: (prompt: string) => Promise<string>): JarvisTool[] {
  return [
    defineTool({
      name: "documents.pdf.build",
      description: "Create a PDF from blocks: headings, paragraphs, bullet lists, tables, images and page breaks.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), title: z.string().optional(), blocks: z.array(blockSchema).min(1) }),
      async execute(value) {
        return renderPdf(workspacePath(value.path), value.blocks, value.title);
      }
    }),
    defineTool({
      name: "documents.docx.build",
      description: "Create a Word document from blocks: headings, paragraphs, bullet lists, tables, images and page breaks.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), title: z.string().optional(), blocks: z.array(blockSchema).min(1) }),
      async execute(value) {
        return renderDocx(workspacePath(value.path), value.blocks, value.title);
      }
    }),
    defineTool({
      name: "documents.docx.edit",
      description: "Edit a Word document: replace text, and add headings, paragraphs, lists, tables or page breaks at the end.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), replace: replacements, append: z.array(blockSchema).default([]) }),
      async execute(value) {
        if (!value.replace.length && !value.append.length) throw new Error("Give replace or append");
        return editDocx(workspacePath(value.path), value.replace, value.append);
      }
    }),
    defineTool({
      name: "documents.pptx.build",
      description: "Create a PowerPoint deck with a theme, and slides with bullets, an image, a chart (bar, line, pie, doughnut, area), a table and speaker notes.",
      capability: "files.write",
      input: z.object({
        path: z.string().min(1),
        title: z.string().min(1),
        subtitle: z.string().optional(),
        theme: pptxThemeSchema.default("light").describe("light, dark, ocean, forest, sunset, or your own colours"),
        slides: z.array(slideSchema).min(1)
      }),
      async execute(value) {
        return buildPptx(workspacePath(value.path), value.title, value.slides, value.theme, value.subtitle);
      }
    }),
    defineTool({
      name: "documents.pptx.edit",
      description: "Replace text on the slides and in the speaker notes of a PowerPoint file.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), replace: replacements }),
      async execute(value) {
        if (!value.replace.length) throw new Error("Give replace");
        return editPptx(workspacePath(value.path), value.replace);
      }
    }),
    defineTool({
      name: "documents.xlsx.table",
      description: "Add a formatted Excel table (filters, banded rows, optional totals) to a new or existing workbook.",
      capability: "files.write",
      input: z.object({
        path: z.string().min(1),
        sheet: z.string().default("Sheet1"),
        name: z.string().optional(),
        header: z.array(z.string().min(1)).min(1),
        rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))),
        style: z.string().default("TableStyleMedium2"),
        at: z.string().regex(/^[A-Z]{1,3}\d{1,7}$/).default("A1"),
        totals: z.boolean().default(false)
      }),
      async execute(value) {
        return addXlsxTable(workspacePath(value.path), value);
      }
    }),
    defineTool({
      name: "documents.markdown.read",
      description: "Read a Markdown file as structured blocks (headings, lists, tables, images).",
      capability: "files.read",
      input: z.object({ path: z.string().min(1) }),
      async execute(value) {
        return { blocks: parseMarkdown(await fs.readFile(workspacePath(value.path), "utf8")) };
      }
    }),
    defineTool({
      name: "documents.markdown.write",
      description: "Write blocks as a Markdown file.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), title: z.string().optional(), blocks: z.array(blockSchema).min(1) }),
      async execute(value) {
        const file = workspacePath(value.path);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, blocksToMarkdown(value.blocks, value.title), "utf8");
        return { ok: true, path: file };
      }
    }),
    defineTool({
      name: "documents.convert",
      description: "Convert a Markdown, text, HTML, Word, PDF or PowerPoint file to PDF, Word or Markdown.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), to: z.enum(["pdf", "docx", "md"]), output: z.string().optional() }),
      async execute(value) {
        const source = workspacePath(value.path);
        const { blocks, title } = await sourceBlocks(source);
        if (!blocks.length) throw new Error("That file has no text to convert");
        const output = workspacePath(value.output ?? value.path.replace(/\.[^./\\]+$/, "") + `.${value.to}`);
        if (output === source) throw new Error("Give an output file name");
        // Images in Markdown are relative to the Markdown file.
        const base = path.relative(workspacePath("."), path.dirname(source));
        const resolved = blocks.map((block) => (block.type === "image" && !path.isAbsolute(block.path) ? { ...block, path: path.join(base, block.path) } : block));
        if (value.to === "pdf") return renderPdf(output, resolved, title);
        if (value.to === "docx") return renderDocx(output, resolved, title);
        await fs.writeFile(output, blocksToMarkdown(resolved, title), "utf8");
        return { ok: true, path: output };
      }
    }),
    defineTool({
      name: "documents.pdf.summarise",
      description: "Summarise a PDF, optionally focusing on a question or topic.",
      capability: "files.read",
      input: z.object({ path: z.string().min(1), focus: z.string().optional(), length: z.enum(["short", "medium", "long"]).default("medium") }),
      async execute(value) {
        if (!summarise) throw new Error("No AI is available to summarise with");
        const { text, pages } = await readPdf(workspacePath(value.path));
        if (!text.trim()) throw new Error("This PDF has no text layer (it may be scanned), so it cannot be summarised");
        const limit = 60000;
        const words = { short: "3 to 5 bullet points", medium: "a paragraph and up to 8 bullet points", long: "a detailed summary with headings" }[value.length];
        const summary = await summarise(
          `Summarise this PDF (${pages} pages) as ${words}.${value.focus ? ` Focus on: ${value.focus}.` : ""} ` +
            "Only use what the document says. Mention page-independent facts such as names, dates and figures.\n\n" +
            text.slice(0, limit)
        );
        return { path: value.path, pages, summary, ...(text.length > limit ? { note: `Only the first ${limit} characters were read.` } : {}) };
      }
    })
  ];
}
