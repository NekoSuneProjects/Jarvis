import { z } from "zod";
import type { AssistantStore } from "./store.js";
import type { EventBus, JarvisEvent } from "../events/event-bus.js";
import type { ToolRouter } from "../tools/tool-router.js";
import { ApprovalRequiredError } from "../permissions/permission-manager.js";
import type { ApprovalManager, ApprovalRequest } from "../permissions/approval-manager.js";
import { allPass, conditionSchema, type Condition, type ConditionSources } from "./conditions.js";
import { mqttTopicMatches } from "../integrations/mqtt.js";
import { matchesStateTrigger } from "./state-triggers.js";

export type RoutineAction =
  | { type:"tool"; tool:string; input?:unknown }
  | { type:"delay"; ms:number }
  | { type:"event"; event:string; payload?:unknown }
  | { type:"if"; conditions:Condition[]; then:RoutineAction[]; else?:RoutineAction[] };

export const routineActionSchema:z.ZodType<RoutineAction>=z.lazy(()=>z.discriminatedUnion("type",[
  z.object({type:z.literal("tool"),tool:z.string().min(1),input:z.unknown().optional()}),
  z.object({type:z.literal("delay"),ms:z.number().min(0)}),
  z.object({type:z.literal("event"),event:z.string().min(1),payload:z.unknown().optional()}),
  z.object({
    type:z.literal("if"),
    conditions:z.array(conditionSchema),
    then:z.array(routineActionSchema),
    else:z.array(routineActionSchema).optional()
  })
])) as z.ZodType<RoutineAction>;

const cooldown={cooldownSeconds:z.number().int().min(0).max(7*24*3600).optional()};
export const routineTriggerSchema=z.discriminatedUnion("type",[
  z.object({type:z.literal("manual"),...cooldown}),
  z.object({type:z.literal("event"),event:z.string().min(1),...cooldown}),
  z.object({type:z.literal("mqtt"),topic:z.string().min(1),...cooldown}),
  z.object({type:z.literal("voice"),phrase:z.string().min(1),match:z.enum(["contains","exact"]).optional(),...cooldown}),
  z.object({
    type:z.literal("time"),
    at:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/,"Use HH:MM"),
    days:z.array(z.number().int().min(0).max(6)).optional(),
    ...cooldown
  }),
  z.object({type:z.literal("webhook"),key:z.string().min(1),...cooldown}),
  // A Home Assistant entity or a saved network device changing state.
  z.object({
    type:z.literal("device"),
    entity:z.string().optional(),
    device:z.string().optional(),
    to:z.union([z.string(),z.number(),z.boolean()]).optional(),
    from:z.union([z.string(),z.number(),z.boolean()]).optional(),
    ...cooldown
  }),
  // Someone arriving at or leaving a zone (home by default).
  z.object({
    type:z.literal("presence"),
    who:z.string().optional(),
    event:z.enum(["arrive","leave","change"]).default("arrive"),
    zone:z.string().default("home"),
    ...cooldown
  })
]);

export const routineDefinitionSchema=z.object({
  name:z.string().trim().min(1),
  enabled:z.boolean().default(true),
  trigger:routineTriggerSchema.default({type:"manual"}),
  conditions:z.array(conditionSchema).default([]),
  actions:z.array(routineActionSchema).min(1)
});
export type RoutineDefinition=z.output<typeof routineDefinitionSchema>;

/** The format routines are exported in and imported from. */
export const routineExportSchema=z.object({
  format:z.literal("jarvis-routines").default("jarvis-routines"),
  version:z.literal(1).default(1),
  routines:z.array(routineDefinitionSchema)
});

type RoutineRow = {
  id:number;
  name:string;
  enabled:number;
  trigger_json:string;
  actions_json:string;
  conditions_json:string;
  last_run_at?:string|null;
};

/** A flat program: an `if` becomes a branch that jumps past its `then` steps when it fails. */
type Op =
  | Exclude<RoutineAction,{type:"if"}>
  | { type:"branch"; conditions:Condition[]; to:number }
  | { type:"jump"; to:number };

export function compileActions(actions:RoutineAction[],out:Op[]=[]):Op[]{
  for(const action of actions){
    if(action.type!=="if"){
      out.push(action);
      continue;
    }
    const branch:Op={type:"branch",conditions:action.conditions,to:-1};
    out.push(branch);
    compileActions(action.then,out);
    if(action.else?.length){
      const jump:Op={type:"jump",to:-1};
      out.push(jump);
      branch.to=out.length;
      compileActions(action.else,out);
      jump.to=out.length;
    }else{
      branch.to=out.length;
    }
  }
  return out;
}

export interface RoutineEngineOptions {
  /** Answers an AI condition: a yes/no question about the context. */
  ask?(question:string,context:unknown):Promise<boolean>;
  network?():"online"|"offline"|"unknown";
}

const MAX_MQTT_TOPICS=500;

export function exportRoutines(rows:Array<Record<string,unknown>>){
  return {
    format:"jarvis-routines" as const,
    version:1 as const,
    routines:rows.map((row)=>({
      name:String(row.name),
      enabled:Boolean(row.enabled),
      trigger:JSON.parse(String(row.trigger_json || "{}")),
      conditions:JSON.parse(String(row.conditions_json || "[]")),
      actions:JSON.parse(String(row.actions_json || "[]"))
    }))
  };
}

export class RoutineEngine {
  private unsubscribe?:()=>void;
  private interval?:NodeJS.Timeout;
  private readonly running=new Set<number>();
  /** Routines whose trigger fired and whose conditions are being checked. */
  private readonly starting=new Set<number>();
  private readonly lastTimeRun=new Map<number,string>();
  private readonly lastMqtt=new Map<string,string>();
  private network:"online"|"offline"|"unknown"="unknown";
  /** Routines paused on an approval, by routine id. */
  private readonly waiting=new Map<number,{approvalId:string;expiresAt:string}>();

  /** Running, or paused on an approval that has not expired. */
  private isBusy(id:number):boolean{
    if(this.running.has(id) || this.starting.has(id)) return true;
    const wait=this.waiting.get(id);
    if(!wait) return false;
    if(Date.parse(wait.expiresAt)>Date.now()) return true;
    this.waiting.delete(id);
    return false;
  }

  constructor(
    private readonly store:AssistantStore,
    private readonly tools:ToolRouter,
    private readonly events:EventBus,
    private readonly approvals?:ApprovalManager,
    private readonly options:RoutineEngineOptions={}
  ) {}

  private readonly sources:ConditionSources={
    tool:(name,input)=>this.tools.execute(name,input),
    network:()=>this.options.network?.() ?? this.network,
    mqtt:(topic)=>this.lastMqtt.get(topic),
    ask:(question,context)=>this.options.ask
      ? this.options.ask(question,context)
      : Promise.resolve(false)
  };

  start(){
    if(this.unsubscribe) return;
    this.unsubscribe=this.events.subscribe((event)=>{
      this.track(event);
      void this.handleEvent(event);
    });
    this.interval=setInterval(()=>void this.checkTimeTriggers(),15000);
    void this.checkTimeTriggers();
  }

  stop(){
    this.unsubscribe?.();
    this.unsubscribe=undefined;
    if(this.interval) clearInterval(this.interval);
    this.interval=undefined;
  }

  private track(event:JarvisEvent){
    if(event.type==="mqtt.message"){
      const {topic,payload}=(event.payload ?? {}) as {topic?:string;payload?:unknown};
      if(typeof topic!=="string") return;
      this.lastMqtt.delete(topic);
      this.lastMqtt.set(topic,String(payload ?? ""));
      if(this.lastMqtt.size>MAX_MQTT_TOPICS) this.lastMqtt.delete(this.lastMqtt.keys().next().value!);
    }else if(event.type==="network.online" || event.type==="network.offline"){
      this.network=event.type==="network.online"?"online":"offline";
    }
  }

  private rows():RoutineRow[]{
    return this.store.listRoutines() as RoutineRow[];
  }

  private conditionsPass(row:RoutineRow,context:unknown):Promise<boolean>{
    const conditions=JSON.parse(row.conditions_json || "[]") as Condition[];
    return allPass(conditions,context,this.sources);
  }

  private coolingDown(row:RoutineRow,trigger:{cooldownSeconds?:number}):boolean{
    if(!trigger.cooldownSeconds || !row.last_run_at) return false;
    return Date.now()-Date.parse(row.last_run_at)<trigger.cooldownSeconds*1000;
  }

  /** Runs a routine from one of its triggers, unless it is busy or cooling down. */
  private async fire(row:RoutineRow,trigger:any,context:unknown){
    if(this.isBusy(row.id) || this.coolingDown(row,trigger)) return undefined;
    // Held until the run starts, so a second event at the same moment cannot slip past the cooldown.
    this.starting.add(row.id);
    let passed=false;
    try{
      passed=await this.conditionsPass(row,context);
    }finally{
      this.starting.delete(row.id);
    }
    if(!passed) return undefined;
    try{
      return await this.start_(row,context,trigger.type);
    }catch{
      return undefined;
    }
  }

  private async handleEvent(event:JarvisEvent){
    if(event.type.startsWith("routine.")) return;

    for(const row of this.rows()){
      if(!row.enabled || this.isBusy(row.id)) continue;
      const trigger=JSON.parse(row.trigger_json || "{}") as any;
      let matches=false;

      if(trigger.type==="event"){
        matches=trigger.event===event.type;
      }else if(trigger.type==="mqtt" && event.type==="mqtt.message"){
        const topic=String((event.payload as any)?.topic ?? "");
        matches=mqttTopicMatches(String(trigger.topic ?? ""),topic);
      }else if(trigger.type==="voice" && event.type==="voice.transcript"){
        const text=String((event.payload as any)?.text ?? "").toLowerCase();
        const phrase=String(trigger.phrase ?? "").toLowerCase();
        matches=Boolean(phrase) && (
          trigger.match==="exact" ? text.trim()===phrase.trim() : text.includes(phrase)
        );
      }else if(trigger.type==="device" || trigger.type==="presence"){
        matches=matchesStateTrigger(trigger,event);
      }

      if(matches) void this.fire(row,trigger,{event});
    }
  }

  private async checkTimeTriggers(){
    const now=new Date();
    const hhmm=`${String(now.getHours()).padStart(2,"0")}:${String(now.getMinutes()).padStart(2,"0")}`;
    const dateKey=`${now.getFullYear()}-${now.getMonth()+1}-${now.getDate()}:${hhmm}`;

    for(const row of this.rows()){
      if(!row.enabled || this.isBusy(row.id)) continue;
      const trigger=JSON.parse(row.trigger_json || "{}") as any;
      if(trigger.type!=="time" || trigger.at!==hhmm) continue;
      if(Array.isArray(trigger.days) && !trigger.days.includes(now.getDay())) continue;
      if(this.lastTimeRun.get(row.id)===dateKey) continue;
      this.lastTimeRun.set(row.id,dateKey);
      void this.fire(row,trigger,{time:now.toISOString()});
    }
  }

  async triggerWebhook(key:string,payload:unknown){
    const matches=this.rows().filter((row)=>{
      if(!row.enabled) return false;
      const trigger=JSON.parse(row.trigger_json || "{}") as any;
      return trigger.type==="webhook" && trigger.key===key;
    });

    const results=[];
    for(const row of matches){
      const trigger=JSON.parse(row.trigger_json || "{}");
      const result=await this.fire(row,trigger,{webhook:key,payload});
      if(result) results.push(result);
    }
    return results;
  }

  /** Runs a routine now, as when asked from the API. Cooldowns do not apply. */
  async run(id:number,context:unknown={}){
    const row=this.store.getRoutine(id) as RoutineRow | undefined;
    if(!row) throw new Error("Routine not found");
    if(!row.enabled) throw new Error("Routine is disabled");
    if(this.isBusy(id)) throw new Error("Routine is already running");
    if(!(await this.conditionsPass(row,context))) {
      this.store.finishRoutineRun(this.store.startRoutineRun(row.id,row.name,"manual",0),"skipped",[],"conditions");
      return {id:row.id,name:row.name,skipped:true,reason:"conditions"};
    }
    return this.start_(row,context,"manual");
  }

  private start_(row:RoutineRow,context:unknown,triggeredBy:string){
    this.store.markRoutineRun(row.id);
    this.events.publish("routine.started",{id:row.id,name:row.name,trigger:triggeredBy});
    return this.execute(row,0,context,[],triggeredBy);
  }

  private scope(context:unknown,results:unknown[]){
    const base=context && typeof context==="object" && !Array.isArray(context) ? context : {value:context};
    return {...base,results,last:results.at(-1)};
  }

  /**
   * Runs a routine's steps from `start`. A tool that needs approval pauses the routine:
   * an approval request is raised and the routine continues once it is approved.
   */
  private async execute(row:RoutineRow,start:number,context:unknown,results:unknown[],triggeredBy:string){
    this.running.add(row.id);
    const runId=this.store.startRoutineRun(row.id,row.name,triggeredBy,start);

    try{
      const ops=compileActions(JSON.parse(row.actions_json) as RoutineAction[]);

      for(let step=start;step<ops.length;step++){
        const op=ops[step];
        if(op.type==="delay"){
          const ms=Math.max(0,Math.min(op.ms,60*60*1000));
          await new Promise((resolve)=>setTimeout(resolve,ms));
          results.push({type:"delay",ms});
        }else if(op.type==="branch"){
          const passed=await allPass(op.conditions,this.scope(context,results),this.sources);
          results.push({type:"if",branch:passed?"then":"else"});
          if(!passed) step=op.to-1;
        }else if(op.type==="jump"){
          step=op.to-1;
        }else if(op.type==="tool"){
          try{
            results.push(await this.tools.execute(op.tool,op.input));
          }catch(error){
            if(!(error instanceof ApprovalRequiredError) || !this.approvals) throw error;
            const approval=this.approvals.request({
              tool:op.tool,
              capability:error.capability,
              input:op.input ?? {},
              actor:`routine:${row.id}`,
              resume:{kind:"routine",routineId:row.id,step,context}
            });
            this.waiting.set(row.id,{approvalId:approval.id,expiresAt:approval.expiresAt});
            this.events.publish("approval.requested",approval);
            this.events.publish("routine.waiting",{
              id:row.id,
              name:row.name,
              step,
              tool:op.tool,
              approvalId:approval.id
            });
            this.store.finishRoutineRun(runId,"waiting",results,`Waiting for approval to run ${op.tool}`);
            return {id:row.id,name:row.name,waiting:true,approval,results};
          }
        }else if(op.type==="event"){
          this.events.publish(op.event,op.payload ?? {});
          results.push({type:"event",event:op.event});
        }
      }

      this.events.publish("routine.completed",{id:row.id,name:row.name});
      this.store.audit("routine",`routine.run:${row.name}`,{id:row.id});
      this.store.finishRoutineRun(runId,"completed",results);
      return {id:row.id,name:row.name,results};
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      this.store.finishRoutineRun(runId,"failed",results,message);
      this.events.publish("routine.failed",{id:row.id,name:row.name,error:message});
      throw error;
    }finally{
      this.running.delete(row.id);
    }
  }

  /**
   * Continues a paused routine once its approval is decided. `outcome` is the result of
   * the approved tool call, or why it did not run.
   */
  async resumeAfterApproval(
    approval:ApprovalRequest,
    outcome:{ok:true;result:unknown}|{ok:false;error:string}
  ){
    const resume=approval.resume;
    if(!resume || resume.kind!=="routine") return undefined;
    if(this.waiting.get(resume.routineId)?.approvalId===approval.id){
      this.waiting.delete(resume.routineId);
    }

    const row=this.store.getRoutine(resume.routineId) as RoutineRow | undefined;
    if(!row) return undefined;
    const stop=(error:string)=>{
      this.store.finishRoutineRun(this.store.startRoutineRun(row.id,row.name,"approval",resume.step),"failed",[],error);
      this.events.publish("routine.failed",{id:row.id,name:row.name,error});
      return {id:row.id,name:row.name,error};
    };

    if(!outcome.ok) return stop(outcome.error==="denied" ? `${approval.tool} was denied` : outcome.error);
    if(!row.enabled) return stop("Routine was disabled while waiting for approval");
    if(this.running.has(row.id)) return stop("Routine is already running");

    try{
      return await this.execute(row,resume.step+1,resume.context,[outcome.result],"approval");
    }catch(error){
      return {id:row.id,name:row.name,error:error instanceof Error?error.message:String(error)};
    }
  }
}
