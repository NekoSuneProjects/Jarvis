import fs from "node:fs/promises";
import path from "node:path";
// Heavy libraries load on first use, so the Core starts faster.
import { z } from "zod";
import { workspacePath } from "../utils/workspace-path.js";
import {
  editXlsx,
  readDocumentText,
  readDocx,
  readPdf,
  readPptx,
  readXlsx
} from "./document-readers.js";
import type { JarvisPlugin } from "./plugin-registry.js";
import { richDocumentTools } from "./rich-documents.js";

async function ensureParent(file:string){
  await fs.mkdir(path.dirname(file),{recursive:true});
}

const readInput=z.object({
  path:z.string().min(1),
  maxChars:z.number().int().min(1).max(200000).default(50000)
});

const readParameters={
  type:"object",
  properties:{
    path:{type:"string",description:"File path relative to the Jarvis workspace"},
    maxChars:{type:"integer",minimum:1,maximum:200000}
  },
  required:["path"],
  additionalProperties:false
};

function clip(text:string,maxChars:number){
  return {text:text.slice(0,maxChars),truncated:text.length>maxChars};
}

export const documentsPlugin:JarvisPlugin={
  id:"documents",
  name:"Documents",
  version:"0.2.0",
  description:"Create and read PDF, Word, Excel and PowerPoint files in the Jarvis workspace.",
  tools:[
    {
      name:"documents.pdf.read",
      description:"Extract the text of a PDF. Scanned pages without a text layer return no text.",
      capability:"files.read",
      parameters:readParameters,
      async execute(input){
        const value=readInput.parse(input);
        const {text,pages}=await readPdf(workspacePath(value.path));
        return {path:value.path,pages,...clip(text,value.maxChars)};
      }
    },
    {
      name:"documents.docx.read",
      description:"Extract the text of a Word DOCX file.",
      capability:"files.read",
      parameters:readParameters,
      async execute(input){
        const value=readInput.parse(input);
        return {path:value.path,...clip(await readDocx(workspacePath(value.path)),value.maxChars)};
      }
    },
    {
      name:"documents.pptx.read",
      description:"Extract the text of each slide in a PowerPoint PPTX file.",
      capability:"files.read",
      parameters:{
        type:"object",
        properties:{path:{type:"string"}},
        required:["path"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({path:z.string().min(1)}).parse(input);
        return {path:value.path,slides:await readPptx(workspacePath(value.path))};
      }
    },
    {
      name:"documents.xlsx.read",
      description:"Read cell values and formulas from an Excel XLSX worksheet. Uses the first sheet if none is named.",
      capability:"files.read",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          sheet:{type:"string"},
          maxRows:{type:"integer",minimum:1,maximum:5000}
        },
        required:["path"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          sheet:z.string().optional(),
          maxRows:z.number().int().min(1).max(5000).default(200)
        }).parse(input);
        return {path:value.path,...await readXlsx(workspacePath(value.path),value.sheet,value.maxRows)};
      }
    },
    {
      name:"documents.xlsx.edit",
      description:"Set cell values or formulas in an existing Excel XLSX worksheet.",
      capability:"files.write",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          sheet:{type:"string"},
          edits:{
            type:"array",
            minItems:1,
            items:{
              type:"object",
              properties:{
                cell:{type:"string",description:"Cell address such as B2"},
                value:{type:["string","number","boolean","null"]},
                formula:{type:"string",description:"Formula such as SUM(A1:A5); replaces value"}
              },
              required:["cell"],
              additionalProperties:false
            }
          }
        },
        required:["path","edits"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          sheet:z.string().optional(),
          edits:z.array(z.object({
            cell:z.string().regex(/^[A-Za-z]{1,3}[1-9]\d{0,6}$/,"Invalid cell address"),
            value:z.union([z.string(),z.number(),z.boolean(),z.null()]).optional(),
            formula:z.string().min(1).optional()
          }).refine(
            (edit)=>edit.value!==undefined || edit.formula!==undefined,
            "Each edit needs a value or a formula"
          )).min(1).max(1000)
        }).parse(input);
        return {ok:true,path:value.path,...await editXlsx(workspacePath(value.path),value.sheet,value.edits)};
      }
    },
    {
      name:"documents.search",
      description:"Find text inside a PDF, DOCX or PPTX file and return matching snippets.",
      capability:"files.read",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          query:{type:"string"},
          limit:{type:"integer",minimum:1,maximum:100}
        },
        required:["path","query"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          query:z.string().trim().min(1),
          limit:z.number().int().min(1).max(100).default(20)
        }).parse(input);
        const text=(await readDocumentText(workspacePath(value.path))).replace(/\s+/g," ");
        const pattern=new RegExp(value.query.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/\s+/g," "),"gi");
        const found=[...text.matchAll(pattern)];
        return {
          path:value.path,
          total:found.length,
          matches:found.slice(0,value.limit).map((match)=>
            text.slice(Math.max(0,match.index-80),match.index+match[0].length+80)
          )
        };
      }
    },
    {
      name:"documents.pdf.create",
      description:"Create a simple text PDF.",
      capability:"files.write",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          title:{type:"string"},
          paragraphs:{type:"array",items:{type:"string"}}
        },
        required:["path","title"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          title:z.string().min(1),
          paragraphs:z.array(z.string()).default([])
        }).parse(input);

        const file=workspacePath(value.path);
        await ensureParent(file);

        const { PDFDocument, StandardFonts } = await import("pdf-lib");
        const pdf=await PDFDocument.create();
        const font=await pdf.embedFont(StandardFonts.Helvetica);
        const bold=await pdf.embedFont(StandardFonts.HelveticaBold);

        let page=pdf.addPage([595.28,841.89]);
        let y=790;

        const drawLine=(text:string,size:number,isBold=false)=>{
          if(y<60){
            page=pdf.addPage([595.28,841.89]);
            y=790;
          }
          page.drawText(text.slice(0,120),{
            x:50,y,size,font:isBold?bold:font
          });
          y-=size+10;
        };

        drawLine(value.title,20,true);
        y-=8;
        for(const paragraph of value.paragraphs){
          for(const line of paragraph.match(/.{1,85}(?:\s+|$)/g) ?? [paragraph]){
            drawLine(line.trim(),11,false);
          }
          y-=8;
        }

        await fs.writeFile(file,await pdf.save());
        return {ok:true,path:file};
      }
    },
    {
      name:"documents.docx.create",
      description:"Create a Word DOCX with a title and paragraphs.",
      capability:"files.write",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          title:{type:"string"},
          paragraphs:{type:"array",items:{type:"string"}}
        },
        required:["path","title"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          title:z.string().min(1),
          paragraphs:z.array(z.string()).default([])
        }).parse(input);

        const file=workspacePath(value.path);
        await ensureParent(file);
        const { Document, HeadingLevel, Packer, Paragraph } = await import("docx");
        const doc=new Document({
          sections:[{
            children:[
              new Paragraph({text:value.title,heading:HeadingLevel.TITLE}),
              ...value.paragraphs.map((text)=>new Paragraph({text}))
            ]
          }]
        });
        await fs.writeFile(file,await Packer.toBuffer(doc));
        return {ok:true,path:file};
      }
    },
    {
      name:"documents.xlsx.create",
      description:"Create an Excel XLSX workbook from rows.",
      capability:"files.write",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          sheet:{type:"string"},
          rows:{type:"array",items:{type:"array",items:{}}}
        },
        required:["path","rows"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          sheet:z.string().default("Sheet1"),
          rows:z.array(z.array(z.any()))
        }).parse(input);

        const file=workspacePath(value.path);
        await ensureParent(file);
        const { Workbook } = (await import("exceljs")).default;
        const workbook=new Workbook();
        const sheet=workbook.addWorksheet(value.sheet);
        for(const row of value.rows) sheet.addRow(row);
        await workbook.xlsx.writeFile(file);
        return {ok:true,path:file};
      }
    },
    {
      name:"documents.pptx.create",
      description:"Create a PowerPoint presentation from slide titles and bullet text.",
      capability:"files.write",
      parameters:{
        type:"object",
        properties:{
          path:{type:"string"},
          title:{type:"string"},
          slides:{
            type:"array",
            items:{
              type:"object",
              properties:{
                title:{type:"string"},
                bullets:{type:"array",items:{type:"string"}}
              },
              required:["title"]
            }
          }
        },
        required:["path","title","slides"],
        additionalProperties:false
      },
      async execute(input){
        const value=z.object({
          path:z.string().min(1),
          title:z.string().min(1),
          slides:z.array(z.object({
            title:z.string().min(1),
            bullets:z.array(z.string()).default([])
          }))
        }).parse(input);

        const file=workspacePath(value.path);
        await ensureParent(file);
        const module=await import("pptxgenjs");
        const PptxCtor:any=(module as any).default ?? module;
        const pptx=new PptxCtor();
        pptx.layout="LAYOUT_WIDE";
        pptx.author="NekoSune Jarvis";
        pptx.subject=value.title;
        pptx.title=value.title;

        for(const item of value.slides){
          const slide=pptx.addSlide();
          slide.addText(item.title,{x:0.6,y:0.45,w:12.1,h:0.7,fontSize:28,bold:true});
          if(item.bullets.length){
            slide.addText(
              item.bullets.map((text)=>({text,options:{bullet:{indent:18}}})),
              {x:0.9,y:1.5,w:11.5,h:5.1,fontSize:20,breakLine:true}
            );
          }
        }

        await pptx.writeFile({fileName:file});
        return {ok:true,path:file};
      }
    }
  ]
};

/** The documents plugin with the builders, editors and converters; summarising needs the AI. */
export function createDocumentsPlugin(summarise?: (prompt: string) => Promise<string>): JarvisPlugin {
  return {
    ...documentsPlugin,
    version: "0.3.0",
    description: "Create, read, edit and convert PDF, Word, Excel, PowerPoint and Markdown files in the Jarvis workspace.",
    tools: [...documentsPlugin.tools, ...richDocumentTools(summarise)]
  };
}
