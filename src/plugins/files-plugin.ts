import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { config } from "../config.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";
import { fileFormatTools, type FileWatchers } from "./file-formats.js";

async function walk(dir:string,root:string,query:string,results:Array<{path:string;type:string}>,limit:number,depth=0){
  if(depth>12 || results.length>=limit) return;
  const entries=await fs.readdir(dir,{withFileTypes:true});
  for(const entry of entries){
    if(results.length>=limit) break;
    const target=path.join(dir,entry.name);
    const relative=path.relative(root,target);
    if(entry.name.toLowerCase().includes(query.toLowerCase())){
      results.push({path:relative,type:entry.isDirectory()?"directory":"file"});
    }
    if(entry.isDirectory()) await walk(target,root,query,results,limit,depth+1);
  }
}

export function createFilesPlugin(watchers:FileWatchers):JarvisPlugin{
  return {
  id:"files",
  name:"Files",
  version:"0.3.0",
  description:"Sandboxed file management under JARVIS_FILES_ROOT: text, CSV, HTML and ZIP files, and folder watching.",
  tools:[
    defineTool({
      name:"files.list",
      description:"List a folder under the Jarvis workspace.",
      capability:"files.read",
      input:z.object({path:z.string().default(".")}),
      async execute(value){
        const dir=workspacePath(value.path);
        const entries=await fs.readdir(dir,{withFileTypes:true});
        return entries.map((entry)=>({name:entry.name,type:entry.isDirectory()?"directory":"file"}));
      }
    }),
    defineTool({
      name:"files.search",
      description:"Recursively search the Jarvis workspace by file or directory name.",
      capability:"files.read",
      input:z.object({
          query:z.string().min(1),
          path:z.string().default("."),
          limit:z.number().int().min(1).max(1000).default(100)
        }),
      async execute(value){
        const root=workspacePath(value.path);
        const results:Array<{path:string;type:string}>=[];
        await walk(root,root,value.query,results,value.limit);
        return results;
      }
    }),
    defineTool({
      name:"files.read_text",
      description:"Read a UTF-8 text file from the Jarvis workspace.",
      capability:"files.read",
      input:z.object({path:z.string().min(1)}),
      async execute(value){
        return {path:value.path,content:await fs.readFile(workspacePath(value.path),"utf8")};
      }
    }),
    defineTool({
      name:"files.write_text",
      description:"Write a UTF-8 text file in the Jarvis workspace.",
      capability:"files.write",
      input:z.object({path:z.string().min(1),content:z.string()}),
      async execute(value){
        const target=workspacePath(value.path);
        await fs.mkdir(path.dirname(target),{recursive:true});
        await fs.writeFile(target,value.content,"utf8");
        return {ok:true,path:value.path};
      }
    }),
    defineTool({
      name:"files.mkdir",
      description:"Create a directory in the Jarvis workspace.",
      capability:"files.write",
      input:z.object({path:z.string().min(1)}),
      async execute(value){
        await fs.mkdir(workspacePath(value.path),{recursive:true});
        return {ok:true,path:value.path};
      }
    }),
    defineTool({
      name:"files.copy",
      description:"Copy a file inside the Jarvis workspace.",
      capability:"files.write",
      input:z.object({from:z.string().min(1),to:z.string().min(1)}),
      async execute(value){
        const source=workspacePath(value.from);
        const target=workspacePath(value.to);
        await fs.mkdir(path.dirname(target),{recursive:true});
        await fs.copyFile(source,target);
        return {ok:true,from:value.from,to:value.to};
      }
    }),
    defineTool({
      name:"files.move",
      description:"Move or rename a file/folder inside the Jarvis workspace.",
      capability:"files.write",
      input:z.object({from:z.string().min(1),to:z.string().min(1)}),
      async execute(value){
        const source=workspacePath(value.from);
        const target=workspacePath(value.to);
        await fs.mkdir(path.dirname(target),{recursive:true});
        await fs.rename(source,target);
        return {ok:true,from:value.from,to:value.to};
      }
    }),
    defineTool({
      name:"files.delete",
      description:"Delete a file or directory inside the Jarvis workspace. Requires file-delete permission.",
      capability:"files.delete",
      input:z.object({path:z.string().min(1),recursive:z.boolean().default(false)}),
      async execute(value){
        await fs.rm(workspacePath(value.path),{recursive:value.recursive,force:false});
        return {ok:true,path:value.path};
      }
    }),
    ...fileFormatTools(watchers)
  ]
  };
}
