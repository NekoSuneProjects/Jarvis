import { z } from "zod";
import { runProcess } from "../utils/process.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

async function docker(args:string[],timeoutMs=30000){
  const result=await runProcess("docker",args,{timeoutMs});
  if(result.code!==0) throw new Error(result.stderr.trim() || `docker exited with ${result.code}`);
  return result.stdout.trim();
}

function jsonLines(out:string){
  return out?out.split("\n").filter(Boolean).map((line)=>JSON.parse(line)):[];
}

export const dockerPlugin:JarvisPlugin={
  id:"docker",
  name:"Docker",
  version:"0.2.0",
  description:"Docker CLI monitoring, containers, images and Compose control.",
  tools:[
    {
      name:"docker.ps",
      description:"List Docker containers.",
      capability:"docker.read",
      async execute(){
        return jsonLines(await docker(["ps","-a","--format","{{json .}}"]));
      }
    },
    defineTool({
      name:"docker.logs",
      description:"Read recent logs from a Docker container.",
      capability:"docker.read",
      input:z.object({container:z.string().min(1),tail:z.number().int().min(1).max(5000).default(100)}),
      async execute(value){
        return {logs:await docker(["logs","--tail",String(value.tail),value.container])};
      }
    }),
    defineTool({
      name:"docker.inspect",
      description:"Inspect a Docker container or image.",
      capability:"docker.read",
      input:z.object({target:z.string().min(1)}),
      async execute(value){
        return JSON.parse(await docker(["inspect",value.target]));
      }
    }),
    {
      name:"docker.stats",
      description:"Read one-shot Docker container resource statistics.",
      capability:"docker.read",
      async execute(){
        return jsonLines(await docker(["stats","--no-stream","--format","{{json .}}"]));
      }
    },
    {
      name:"docker.images",
      description:"List local Docker images.",
      capability:"docker.read",
      async execute(){
        return jsonLines(await docker(["images","--format","{{json .}}"]));
      }
    },
    defineTool({
      name:"docker.pull",
      description:"Pull a Docker image. Requires control permission.",
      capability:"docker.control",
      input:z.object({image:z.string().min(1)}),
      async execute(value){
        return {output:await docker(["pull",value.image],120000)};
      }
    }),
    ...(["start","stop","restart"] as const).map((action)=>(defineTool({
      name:`docker.${action}`,
      description:`${action} a Docker container.`,
      capability:"docker.control",
      input:z.object({container:z.string().min(1)}),
      async execute(value){
        return {output:await docker([action,value.container])};
      }
    }))),
    defineTool({
      name:"docker.compose.ps",
      description:"List services in a Docker Compose project.",
      capability:"docker.read",
      input:z.object({file:z.string().min(1),project:z.string().optional()}),
      async execute(value){
        const args=["compose","-f",value.file];
        if(value.project) args.push("-p",value.project);
        args.push("ps","--format","json");
        const out=await docker(args);
        try{return JSON.parse(out);}catch{return {raw:out};}
      }
    }),
    ...(["up","down","restart","pull"] as const).map((action)=>(defineTool({
      name:`docker.compose.${action}`,
      description:`${action} a Docker Compose project. Requires control permission.`,
      capability:"docker.control",
      input:z.object({
          file:z.string().min(1),
          project:z.string().optional(),
          detach:z.boolean().default(true)
        }),
      async execute(value){
        const args=["compose","-f",value.file];
        if(value.project) args.push("-p",value.project);
        args.push(action);
        if(action==="up" && value.detach) args.push("-d");
        return {output:await docker(args,120000)};
      }
    })))
  ]
};
