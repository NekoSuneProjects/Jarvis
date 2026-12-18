import { z } from "zod";
import type { AssistantStore } from "../assistant/store.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const fireAt=z.string().datetime({offset:true})
  .describe("ISO-8601 date and time with a UTC offset, e.g. 2026-01-31T07:30:00+00:00");
const repeatRule=z.string().optional()
  .describe("iCalendar RRULE, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");

export function createAssistantPlugin(store:AssistantStore):JarvisPlugin {
  return {
    id:"assistant",
    name:"Assistant",
    version:"0.2.0",
    description:"Local timers, alarms, reminders, notes and lists.",
    tools:[
      {
        name:"assistant.timer.create",
        description:"Create a named countdown timer.",
        capability:"assistant.local",
        parameters:{
          type:"object",
          properties:{name:{type:"string"},durationMs:{type:"number",exclusiveMinimum:0,description:"Milliseconds; 10 minutes is 600000"}},
          required:["durationMs"],
          additionalProperties:false
        },
        async execute(input){
          const value=z.object({name:z.string().default("Timer"),durationMs:z.number().positive()}).parse(input);
          return store.createTimer(value.name,value.durationMs);
        }
      },
      {
        name:"assistant.timer.list",
        description:"List active/paused timers.",
        capability:"assistant.local",
        async execute(){return store.listTimers();}
      },
      defineTool({
        name:"assistant.timer.pause",
        description:"Pause a running timer by ID.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive()}),
        async execute(value){
          return {ok:store.pauseTimer(value.id)};
        }
      }),
      defineTool({
        name:"assistant.timer.resume",
        description:"Resume a paused timer by ID.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive()}),
        async execute(value){
          return {ok:store.resumeTimer(value.id)};
        }
      }),
      defineTool({
        name:"assistant.timer.add_time",
        description:"Add or subtract milliseconds from a timer.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive(),deltaMs:z.number().int().describe("Milliseconds to add; negative to subtract")}),
        async execute(value){
          return {ok:store.addTimerTime(value.id,value.deltaMs)};
        }
      }),
      defineTool({
        name:"assistant.timer.cancel",
        description:"Cancel a running or paused timer.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive()}),
        async execute(value){
          return {ok:store.cancelTimer(value.id)};
        }
      }),
      defineTool({
        name:"assistant.alarm.create",
        description:"Create an alarm using an ISO-8601 fire time and optional RRULE such as FREQ=DAILY.",
        capability:"assistant.local",
        input:z.object({name:z.string().default("Alarm"),fireAt,repeatRule}),
        async execute(value){
          return store.createAlarm(value.name,value.fireAt,value.repeatRule);
        }
      }),
      {
        name:"assistant.alarm.list",
        description:"List enabled alarms.",
        capability:"assistant.local",
        async execute(){return store.listAlarms();}
      },
      defineTool({
        name:"assistant.alarm.cancel",
        description:"Delete an alarm by ID.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive()}),
        async execute(value){
          return {ok:store.deleteAlarm(value.id)};
        }
      }),
      defineTool({
        name:"assistant.reminder.create",
        description:"Create a reminder using an ISO-8601 fire time and optional RRULE.",
        capability:"assistant.local",
        input:z.object({text:z.string().min(1),fireAt,repeatRule}),
        async execute(value){
          return store.createReminder(value.text,value.fireAt,value.repeatRule);
        }
      }),
      {
        name:"assistant.reminder.list",
        description:"List incomplete reminders.",
        capability:"assistant.local",
        async execute(){return store.listReminders();}
      },
      defineTool({
        name:"assistant.reminder.snooze",
        description:"Snooze a reminder by a duration in milliseconds.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive(),durationMs:z.number().int().positive().describe("Milliseconds; 10 minutes is 600000")}),
        async execute(value){
          return {ok:store.snoozeReminder(value.id,value.durationMs)};
        }
      }),
      defineTool({
        name:"assistant.reminder.complete",
        description:"Mark a reminder complete.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive()}),
        async execute(value){
          return {ok:store.completeReminder(value.id)};
        }
      }),
      defineTool({
        name:"assistant.reminder.delete",
        description:"Delete a reminder.",
        capability:"assistant.local",
        input:z.object({id:z.number().int().positive()}),
        async execute(value){
          return {ok:store.deleteReminder(value.id)};
        }
      }),
      defineTool({
        name:"assistant.note.create",
        description:"Create a local note.",
        capability:"assistant.local",
        input:z.object({title:z.string().min(1),body:z.string().default(""),tags:z.array(z.string()).default([])}),
        async execute(value){
          return store.createNote(value.title,value.body,value.tags);
        }
      }),
      defineTool({
        name:"assistant.list.add",
        description:"Add an item to a named list.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1),text:z.string().min(1)}),
        async execute(value){
          return store.addListItem(value.list,value.text);
        }
      }),
      defineTool({
        name:"assistant.list.read",
        description:"Read the items on a named list, such as shopping.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1)}),
        async execute(value){return store.getList(value.list);}
      }),
      {
        name:"assistant.note.list",
        description:"Read saved notes.",
        capability:"assistant.local",
        async execute(){return store.listNotes();}
      }
    ]
  };
}
