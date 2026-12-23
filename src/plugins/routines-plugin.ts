import { z } from "zod";
import type { AssistantStore } from "../assistant/store.js";
import type { RoutineEngine } from "../assistant/routine-engine.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createRoutinesPlugin(store:AssistantStore,engine:RoutineEngine):JarvisPlugin{
  const find=(value:{id?:number;name?:string})=>{
    const rows=store.listRoutines() as Array<{id:number;name:string}>;
    const row=value.id!==undefined
      ? rows.find((item)=>item.id===value.id)
      : rows.find((item)=>item.name.toLowerCase()===value.name?.trim().toLowerCase());
    if(!row) throw new Error(`No routine ${value.id ?? `called "${value.name}"`}`);
    return row;
  };

  return {
    id:"routines",
    name:"Routines",
    version:"0.1.0",
    description:"Run saved routines and read their run logs.",
    tools:[
      defineTool({
        name:"routines.list",
        description:"List saved routines with their triggers and whether they are on.",
        capability:"assistant.local",
        input:z.object({}),
        async execute(){
          return (store.listRoutines() as Array<Record<string,any>>).map((row)=>({
            id:row.id,
            name:row.name,
            enabled:Boolean(row.enabled),
            trigger:JSON.parse(row.trigger_json || "{}"),
            lastRunAt:row.last_run_at ?? null
          }));
        }
      }),
      defineTool({
        name:"routines.run",
        description:"Run a saved routine now, by ID or name. Each of its steps still asks permission as usual.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive().optional(),name:z.string().optional()})
          .refine((value)=>value.id!==undefined || value.name,{message:"Give an id or a name"}),
        async execute(value){
          return engine.run(find(value).id);
        }
      }),
      defineTool({
        name:"routines.logs",
        description:"Read recent routine runs: when, what started them, the outcome and any error.",
        capability:"assistant.local",
        input:z.object({
          id:z.number().int().positive().optional(),
          name:z.string().optional(),
          limit:z.number().int().min(1).max(200).default(20)
        }),
        async execute(value){
          const routineId=value.id!==undefined || value.name ? find(value).id : undefined;
          return store.listRoutineRuns(routineId,value.limit);
        }
      })
    ]
  };
}
