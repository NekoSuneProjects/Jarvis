import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableRow,
  TableCell,
  ImageRun,
} from "docx";
import ExcelJS from "exceljs";
import { z } from "zod";
import { workspacePath } from "../utils/workspace-path.js";
import {
  editXlsx,
  readDocumentText,
  readDocx,
  readPdf,
  readPptx,
  readXlsx,
} from "./document-readers.js";
import type { JarvisPlugin } from "./plugin-registry.js";
import type { AiProvider } from "../ai/types.js";

async function ensureParent(file: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
}

const readInput = z.object({
  path: z.string().min(1),
  maxChars: z.number().int().min(1).max(200000).default(50000),
});

const readParameters = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "File path relative to the Jarvis workspace",
    },
    maxChars: { type: "integer", minimum: 1, maximum: 200000 },
  },
  required: ["path"],
  additionalProperties: false,
};

function clip(text: string, maxChars: number) {
  return { text: text.slice(0, maxChars), truncated: text.length > maxChars };
}

export function createDocumentsPlugin(ai: AiProvider): JarvisPlugin {
  return {
    id: "documents",
    name: "Documents",
    version: "0.2.0",
    description:
      "Create and read PDF, Word, Excel and PowerPoint files in the Jarvis workspace.",
    tools: [
      {
        name: "documents.pdf.read",
        description:
          "Extract the text of a PDF. Scanned pages without a text layer return no text.",
        capability: "files.read",
        parameters: readParameters,
        async execute(input) {
          const value = readInput.parse(input);
          const { text, pages } = await readPdf(workspacePath(value.path));
          return { path: value.path, pages, ...clip(text, value.maxChars) };
        },
      },
      {
        name: "documents.docx.read",
        description: "Extract the text of a Word DOCX file.",
        capability: "files.read",
        parameters: readParameters,
        async execute(input) {
          const value = readInput.parse(input);
          return {
            path: value.path,
            ...clip(await readDocx(workspacePath(value.path)), value.maxChars),
          };
        },
      },
      {
        name: "documents.pptx.read",
        description:
          "Extract the text of each slide in a PowerPoint PPTX file.",
        capability: "files.read",
        parameters: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z.object({ path: z.string().min(1) }).parse(input);
          return {
            path: value.path,
            slides: await readPptx(workspacePath(value.path)),
          };
        },
      },
      {
        name: "documents.xlsx.read",
        description:
          "Read cell values and formulas from an Excel XLSX worksheet. Uses the first sheet if none is named.",
        capability: "files.read",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            sheet: { type: "string" },
            maxRows: { type: "integer", minimum: 1, maximum: 5000 },
          },
          required: ["path"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              sheet: z.string().optional(),
              maxRows: z.number().int().min(1).max(5000).default(200),
            })
            .parse(input);
          return {
            path: value.path,
            ...(await readXlsx(
              workspacePath(value.path),
              value.sheet,
              value.maxRows,
            )),
          };
        },
      },
      {
        name: "documents.xlsx.edit",
        description:
          "Set cell values or formulas in an existing Excel XLSX worksheet.",
        capability: "files.write",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            sheet: { type: "string" },
            edits: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                properties: {
                  cell: {
                    type: "string",
                    description: "Cell address such as B2",
                  },
                  value: { type: ["string", "number", "boolean", "null"] },
                  formula: {
                    type: "string",
                    description: "Formula such as SUM(A1:A5); replaces value",
                  },
                },
                required: ["cell"],
                additionalProperties: false,
              },
            },
          },
          required: ["path", "edits"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              sheet: z.string().optional(),
              edits: z
                .array(
                  z
                    .object({
                      cell: z
                        .string()
                        .regex(
                          /^[A-Za-z]{1,3}[1-9]\d{0,6}$/,
                          "Invalid cell address",
                        ),
                      value: z
                        .union([z.string(), z.number(), z.boolean(), z.null()])
                        .optional(),
                      formula: z.string().min(1).optional(),
                    })
                    .refine(
                      (edit) =>
                        edit.value !== undefined || edit.formula !== undefined,
                      "Each edit needs a value or a formula",
                    ),
                )
                .min(1)
                .max(1000),
            })
            .parse(input);
          return {
            ok: true,
            path: value.path,
            ...(await editXlsx(
              workspacePath(value.path),
              value.sheet,
              value.edits,
            )),
          };
        },
      },
      {
        name: "documents.search",
        description:
          "Find text inside a PDF, DOCX or PPTX file and return matching snippets.",
        capability: "files.read",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            query: { type: "string" },
            limit: { type: "integer", minimum: 1, maximum: 100 },
          },
          required: ["path", "query"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              query: z.string().trim().min(1),
              limit: z.number().int().min(1).max(100).default(20),
            })
            .parse(input);
          const text = (
            await readDocumentText(workspacePath(value.path))
          ).replace(/\s+/g, " ");
          const pattern = new RegExp(
            value.query
              .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
              .replace(/\s+/g, " "),
            "gi",
          );
          const found = [...text.matchAll(pattern)];
          return {
            path: value.path,
            total: found.length,
            matches: found
              .slice(0, value.limit)
              .map((match) =>
                text.slice(
                  Math.max(0, match.index - 80),
                  match.index + match[0].length + 80,
                ),
              ),
          };
        },
      },
      {
        name: "documents.pdf.create",
        description: "Create a simple text PDF.",
        capability: "files.write",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            title: { type: "string" },
            paragraphs: { type: "array", items: { type: "string" } },
          },
          required: ["path", "title"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              title: z.string().min(1),
              paragraphs: z.array(z.string()).default([]),
            })
            .parse(input);

          const file = workspacePath(value.path);
          await ensureParent(file);

          const pdf = await PDFDocument.create();
          const font = await pdf.embedFont(StandardFonts.Helvetica);
          const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

          let page = pdf.addPage([595.28, 841.89]);
          let y = 790;

          const drawLine = (text: string, size: number, isBold = false) => {
            if (y < 60) {
              page = pdf.addPage([595.28, 841.89]);
              y = 790;
            }
            page.drawText(text.slice(0, 120), {
              x: 50,
              y,
              size,
              font: isBold ? bold : font,
            });
            y -= size + 10;
          };

          drawLine(value.title, 20, true);
          y -= 8;
          for (const paragraph of value.paragraphs) {
            for (const line of paragraph.match(/.{1,85}(?:\s+|$)/g) ?? [
              paragraph,
            ]) {
              drawLine(line.trim(), 11, false);
            }
            y -= 8;
          }

          await fs.writeFile(file, await pdf.save());
          return { ok: true, path: file };
        },
      },
      {
        name: "documents.pdf.summarize",
        description:
          "Extract text from a PDF and summarise it with the configured AI provider.",
        capability: "files.read",
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              prompt: z
                .string()
                .default("Summarise this PDF clearly and concisely."),
            })
            .parse(input);
          const { PDFParse } = await import("pdf-parse");
          const parser = new PDFParse({
            data: await fs.readFile(workspacePath(value.path)),
          });
          try {
            const result = await parser.getText();
            const text = (result as any).text ?? String(result);
            const response = await ai.chat({
              messages: [
                {
                  role: "user",
                  content: `${value.prompt}\n\nPDF text:\n${text.slice(0, 120000)}`,
                },
              ],
            });
            return {
              summary: response.content,
              provider: response.provider,
              model: response.model,
            };
          } finally {
            await parser.destroy().catch(() => {});
          }
        },
      },
      {
        name: "documents.pdf.append",
        description:
          "Append a page to an existing PDF with text, an optional image and a simple table.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              title: z.string().optional(),
              paragraphs: z.array(z.string()).default([]),
              imagePath: z.string().optional(),
              table: z.array(z.array(z.string())).optional(),
            })
            .parse(input);
          const file = workspacePath(value.path);
          const pdf = await PDFDocument.load(await fs.readFile(file));
          const font = await pdf.embedFont(StandardFonts.Helvetica);
          const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
          const page = pdf.addPage([595.28, 841.89]);
          let y = 790;
          if (value.title) {
            page.drawText(value.title, { x: 50, y, size: 18, font: bold });
            y -= 34;
          }
          for (const paragraph of value.paragraphs) {
            for (const line of paragraph.match(/.{1,80}(?:\s+|$)/g) ?? [
              paragraph,
            ]) {
              page.drawText(line.trim(), { x: 50, y, size: 10, font });
              y -= 16;
            }
            y -= 6;
          }
          if (value.table?.length) {
            const colCount = Math.max(...value.table.map((row) => row.length));
            const colWidth = 480 / Math.max(1, colCount);
            for (const row of value.table) {
              let x = 50;
              for (let i = 0; i < colCount; i++) {
                const text = String(row[i] ?? "").slice(0, 40);
                page.drawRectangle({
                  x,
                  y: y - 16,
                  width: colWidth,
                  height: 20,
                  borderWidth: 0.5,
                });
                page.drawText(text, { x: x + 3, y: y - 10, size: 8, font });
                x += colWidth;
              }
              y -= 20;
            }
            y -= 12;
          }
          if (value.imagePath) {
            const imageBytes = await fs.readFile(
              workspacePath(value.imagePath),
            );
            const lower = value.imagePath.toLowerCase();
            const image = lower.endsWith(".png")
              ? await pdf.embedPng(imageBytes)
              : await pdf.embedJpg(imageBytes);
            const scale = Math.min(
              480 / image.width,
              Math.max(1, Math.min(300, y - 60)) / image.height,
              1,
            );
            page.drawImage(image, {
              x: 50,
              y: Math.max(40, y - image.height * scale),
              width: image.width * scale,
              height: image.height * scale,
            });
          }
          await fs.writeFile(file, await pdf.save());
          return { ok: true, path: value.path };
        },
      },
      {
        name: "documents.pdf.export",
        description: "Copy/export a PDF to another workspace path.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({ from: z.string().min(1), to: z.string().min(1) })
            .parse(input);
          const target = workspacePath(value.to);
          await ensureParent(target);
          await fs.copyFile(workspacePath(value.from), target);
          return { ok: true, path: value.to };
        },
      },
      {
        name: "documents.docx.create",
        description: "Create a Word DOCX with a title and paragraphs.",
        capability: "files.write",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            title: { type: "string" },
            paragraphs: { type: "array", items: { type: "string" } },
          },
          required: ["path", "title"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              title: z.string().min(1),
              paragraphs: z.array(z.string()).default([]),
            })
            .parse(input);

          const file = workspacePath(value.path);
          await ensureParent(file);
          const doc = new Document({
            sections: [
              {
                children: [
                  new Paragraph({
                    text: value.title,
                    heading: HeadingLevel.TITLE,
                  }),
                  ...value.paragraphs.map((text) => new Paragraph({ text })),
                ],
              },
            ],
          });
          await fs.writeFile(file, await Packer.toBuffer(doc));
          return { ok: true, path: file };
        },
      },
      {
        name: "documents.docx.replace_text",
        description: "Edit an existing DOCX by replacing text in document XML.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              replacements: z.record(z.string(), z.string()),
            })
            .parse(input);
          const file = workspacePath(value.path);
          const { default: JSZip } = await import("jszip");
          const zip = await JSZip.loadAsync(await fs.readFile(file));
          const doc = zip.file("word/document.xml");
          if (!doc) throw new Error("DOCX document.xml not found");
          let xml = await doc.async("string");
          for (const [from, to] of Object.entries(value.replacements)) {
            xml = xml.split(from).join(to);
          }
          zip.file("word/document.xml", xml);
          await fs.writeFile(
            file,
            await zip.generateAsync({ type: "nodebuffer" }),
          );
          return { ok: true, path: value.path };
        },
      },
      {
        name: "documents.docx.build",
        description:
          "Create DOCX content with headings, paragraphs, tables and images.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              blocks: z.array(
                z.union([
                  z.object({ type: z.literal("paragraph"), text: z.string() }),
                  z.object({
                    type: z.literal("heading"),
                    text: z.string(),
                    level: z.number().int().min(1).max(6).default(1),
                  }),
                  z.object({
                    type: z.literal("table"),
                    rows: z.array(z.array(z.string())).min(1),
                  }),
                  z.object({
                    type: z.literal("image"),
                    path: z.string().min(1),
                    width: z.number().int().positive().default(400),
                    height: z.number().int().positive().default(300),
                  }),
                ]),
              ),
            })
            .parse(input);
          const children: any[] = [];
          for (const block of value.blocks) {
            if (block.type === "paragraph")
              children.push(new Paragraph({ text: block.text }));
            else if (block.type === "heading") {
              const levels = [
                HeadingLevel.HEADING_1,
                HeadingLevel.HEADING_2,
                HeadingLevel.HEADING_3,
                HeadingLevel.HEADING_4,
                HeadingLevel.HEADING_5,
                HeadingLevel.HEADING_6,
              ];
              children.push(
                new Paragraph({
                  text: block.text,
                  heading: levels[block.level - 1],
                }),
              );
            } else if (block.type === "table") {
              children.push(
                new Table({
                  rows: block.rows.map(
                    (row) =>
                      new TableRow({
                        children: row.map(
                          (cell) =>
                            new TableCell({
                              children: [new Paragraph({ text: cell })],
                            }),
                        ),
                      }),
                  ),
                }),
              );
            } else if (block.type === "image") {
              children.push(
                new Paragraph({
                  children: [
                    new ImageRun({
                      type: block.path.toLowerCase().endsWith(".png")
                        ? "png"
                        : "jpg",
                      data: await fs.readFile(workspacePath(block.path)),
                      transformation: {
                        width: block.width,
                        height: block.height,
                      },
                    }),
                  ],
                }),
              );
            }
          }
          const file = workspacePath(value.path);
          await ensureParent(file);
          const doc = new Document({ sections: [{ children }] });
          await fs.writeFile(file, await Packer.toBuffer(doc));
          return { ok: true, path: value.path };
        },
      },
      {
        name: "documents.xlsx.create",
        description: "Create an Excel XLSX workbook from rows.",
        capability: "files.write",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            sheet: { type: "string" },
            rows: { type: "array", items: { type: "array", items: {} } },
          },
          required: ["path", "rows"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              sheet: z.string().default("Sheet1"),
              rows: z.array(z.array(z.any())),
            })
            .parse(input);

          const file = workspacePath(value.path);
          await ensureParent(file);
          const workbook = new ExcelJS.Workbook();
          const sheet = workbook.addWorksheet(value.sheet);
          for (const row of value.rows) sheet.addRow(row);
          await workbook.xlsx.writeFile(file);
          return { ok: true, path: file };
        },
      },
      {
        name: "documents.xlsx.table",
        description: "Create an XLSX workbook containing an Excel table.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              sheet: z.string().default("Sheet1"),
              tableName: z
                .string()
                .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
                .default("JarvisTable"),
              columns: z.array(z.string()).min(1),
              rows: z.array(z.array(z.any())),
            })
            .parse(input);
          const file = workspacePath(value.path);
          await ensureParent(file);
          const workbook = new ExcelJS.Workbook();
          const sheet = workbook.addWorksheet(value.sheet);
          sheet.addTable({
            name: value.tableName,
            ref: "A1",
            headerRow: true,
            totalsRow: false,
            style: { theme: "TableStyleMedium2", showRowStripes: true },
            columns: value.columns.map((name) => ({ name })),
            rows: value.rows,
          });
          await workbook.xlsx.writeFile(file);
          return { ok: true, path: value.path };
        },
      },
      {
        name: "documents.pptx.build",
        description:
          "Create PowerPoint slides with text, images, charts and a named theme.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              title: z.string().default("Jarvis Presentation"),
              theme: z
                .object({
                  headFontFace: z.string().default("Aptos Display"),
                  bodyFontFace: z.string().default("Aptos"),
                })
                .optional(),
              slides: z.array(
                z.object({
                  title: z.string().min(1),
                  bullets: z.array(z.string()).default([]),
                  imagePath: z.string().optional(),
                  chart: z
                    .object({
                      labels: z.array(z.string()).min(1),
                      values: z.array(z.number()).min(1),
                      name: z.string().default("Series"),
                    })
                    .optional(),
                }),
              ),
            })
            .parse(input);
          const file = workspacePath(value.path);
          await ensureParent(file);
          const module = await import("pptxgenjs");
          const PptxCtor: any = (module as any).default ?? module;
          const pptx: any = new PptxCtor();
          pptx.layout = "LAYOUT_WIDE";
          pptx.author = "NekoSune Jarvis";
          pptx.title = value.title;
          if (value.theme) {
            pptx.theme = {
              headFontFace: value.theme.headFontFace,
              bodyFontFace: value.theme.bodyFontFace,
              lang: "en-GB",
            };
          }
          for (const item of value.slides) {
            const slide = pptx.addSlide();
            slide.addText(item.title, {
              x: 0.6,
              y: 0.35,
              w: 12,
              h: 0.7,
              fontSize: 28,
              bold: true,
            });
            if (item.bullets.length) {
              slide.addText(
                item.bullets.map((text) => ({
                  text,
                  options: { bullet: { indent: 18 } },
                })),
                { x: 0.8, y: 1.3, w: 6, h: 5.3, fontSize: 18, breakLine: true },
              );
            }
            if (item.imagePath) {
              slide.addImage({
                path: workspacePath(item.imagePath),
                x: 7.1,
                y: 1.3,
                w: 5.4,
                h: 3.2,
              });
            }
            if (item.chart) {
              slide.addChart(
                pptx.ChartType?.bar ?? "bar",
                [
                  {
                    name: item.chart.name,
                    labels: item.chart.labels,
                    values: item.chart.values,
                  },
                ],
                { x: 7.1, y: 4.7, w: 5.4, h: 2.2 },
              );
            }
          }
          await pptx.writeFile({ fileName: file });
          return { ok: true, path: value.path };
        },
      },
      {
        name: "documents.pptx.create",
        description:
          "Create a PowerPoint presentation from slide titles and bullet text.",
        capability: "files.write",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            title: { type: "string" },
            slides: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  bullets: { type: "array", items: { type: "string" } },
                },
                required: ["title"],
              },
            },
          },
          required: ["path", "title", "slides"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              path: z.string().min(1),
              title: z.string().min(1),
              slides: z.array(
                z.object({
                  title: z.string().min(1),
                  bullets: z.array(z.string()).default([]),
                }),
              ),
            })
            .parse(input);

          const file = workspacePath(value.path);
          await ensureParent(file);
          const module = await import("pptxgenjs");
          const PptxCtor: any = (module as any).default ?? module;
          const pptx = new PptxCtor();
          pptx.layout = "LAYOUT_WIDE";
          pptx.author = "NekoSune Jarvis";
          pptx.subject = value.title;
          pptx.title = value.title;

          for (const item of value.slides) {
            const slide = pptx.addSlide();
            slide.addText(item.title, {
              x: 0.6,
              y: 0.45,
              w: 12.1,
              h: 0.7,
              fontSize: 28,
              bold: true,
            });
            if (item.bullets.length) {
              slide.addText(
                item.bullets.map((text) => ({
                  text,
                  options: { bullet: { indent: 18 } },
                })),
                {
                  x: 0.9,
                  y: 1.5,
                  w: 11.5,
                  h: 5.1,
                  fontSize: 20,
                  breakLine: true,
                },
              );
            }
          }

          await pptx.writeFile({ fileName: file });
          return { ok: true, path: file };
        },
      },
    ],
  };
}
