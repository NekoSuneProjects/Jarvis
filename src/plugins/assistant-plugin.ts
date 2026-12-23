import { z } from "zod";
import type { AssistantStore } from "../assistant/store.js";
import { announce } from "../assistant/alerts.js";
import type { EventBus } from "../events/event-bus.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const fireAt=z.string().datetime({offset:true})
  .describe("ISO-8601 date and time with a UTC offset, e.g. 2026-01-31T07:30:00+00:00");
const repeatRule=z.string().optional()
  .describe("iCalendar RRULE, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
const id=z.number().int().positive();
const priority=z.enum(["low","normal","high","critical"]);

const DAY_CODES=["SU","MO","TU","WE","TH","FR","SA"] as const;
const DAY_NAMES=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
const days=z.array(z.union([
  z.enum(["weekdays","weekends","everyday"]),
  z.enum(DAY_NAMES as [string,...string[]])
])).optional().describe("Repeat on these days, such as [\"weekdays\"] or [\"monday\",\"friday\"]; overrides repeatRule");

/** ["weekdays"] or ["monday","friday"] to an RRULE such as FREQ=WEEKLY;BYDAY=MO,FR. */
export function daysToRule(list?:string[]):string|undefined{
  if(!list?.length) return undefined;
  const picked=new Set<number>();
  for(const item of list){
    if(item==="weekdays") [1,2,3,4,5].forEach((day)=>picked.add(day));
    else if(item==="weekends") [0,6].forEach((day)=>picked.add(day));
    else if(item==="everyday") [0,1,2,3,4,5,6].forEach((day)=>picked.add(day));
    else picked.add(DAY_NAMES.indexOf(item));
  }
  if(picked.size===7) return "FREQ=DAILY";
  return `FREQ=WEEKLY;BYDAY=${[...picked].sort().map((day)=>DAY_CODES[day]).join(",")}`;
}

export function createAssistantPlugin(store:AssistantStore,events?:EventBus):JarvisPlugin{
  return {
    id:"assistant",
    name:"Assistant",
    version:"0.3.0",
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
        input:z.object({id}),
        async execute(value){
          return {ok:store.pauseTimer(value.id)};
        }
      }),
      defineTool({
        name:"assistant.timer.resume",
        description:"Resume a paused timer by ID.",
        capability:"assistant.local",
        input:z.object({id}),
        async execute(value){
          return {ok:store.resumeTimer(value.id)};
        }
      }),
      defineTool({
        name:"assistant.timer.add_time",
        description:"Add or subtract milliseconds from a timer.",
        capability:"assistant.local",
        input:z.object({id,deltaMs:z.number().int().describe("Milliseconds to add; negative to subtract")}),
        async execute(value){
          return {ok:store.addTimerTime(value.id,value.deltaMs)};
        }
      }),
      defineTool({
        name:"assistant.timer.cancel",
        description:"Cancel a running or paused timer.",
        capability:"assistant.local",
        input:z.object({id}),
        async execute(value){
          return {ok:store.cancelTimer(value.id)};
        }
      }),
      defineTool({
        name:"assistant.alarm.create",
        description:"Create an alarm at an ISO-8601 time, optionally repeating (days such as weekdays, or an RRULE) and with a sound.",
        capability:"assistant.local",
        input:z.object({
          name:z.string().default("Alarm"),
          fireAt,
          repeatRule,
          days,
          sound:z.string().optional().describe("Sound name or file for the alarm, such as chime or birds.mp3")
        }),
        async execute(value){
          return store.createAlarm(value.name,value.fireAt,daysToRule(value.days) ?? value.repeatRule,value.sound);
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
        input:z.object({id}),
        async execute(value){
          return {ok:store.deleteAlarm(value.id)};
        }
      }),
      defineTool({
        name:"assistant.alarm.snooze",
        description:"Snooze a ringing alarm: it stops now and rings again after some minutes.",
        capability:"assistant.local",
        input:z.object({
          id:id.optional().describe("The alarm; leave out for the one that rang last"),
          minutes:z.number().min(1).max(120).default(9)
        }),
        async execute(value){
          const snoozed=store.snoozeAlarm(value.id,value.minutes*60000);
          if(!snoozed) throw new Error("No alarm to snooze");
          events?.publish("alarm.dismissed",{id:snoozed.snoozedFrom,snoozed:true});
          return snoozed;
        }
      }),
      defineTool({
        name:"assistant.alarm.dismiss",
        description:"Dismiss (stop) a ringing alarm. A repeating alarm still rings next time.",
        capability:"assistant.local",
        input:z.object({id:id.optional().describe("The alarm; leave out for the one that rang last")}),
        async execute(value){
          const dismissed=store.dismissAlarm(value.id);
          if(!dismissed) throw new Error("No alarm to dismiss");
          events?.publish("alarm.dismissed",{id:dismissed.id,snoozed:false});
          return {ok:true,id:dismissed.id};
        }
      }),
      defineTool({
        name:"assistant.reminder.create",
        description:"Create a reminder using an ISO-8601 fire time, optional RRULE and priority.",
        capability:"assistant.local",
        input:z.object({text:z.string().min(1),fireAt,repeatRule,days,priority:priority.default("normal")}),
        async execute(value){
          return store.createReminder(value.text,value.fireAt,daysToRule(value.days) ?? value.repeatRule,value.priority);
        }
      }),
      defineTool({
        name:"assistant.reminder.list",
        description:"List incomplete reminders, most important first if asked.",
        capability:"assistant.local",
        input:z.object({minPriority:priority.optional()}),
        async execute(value){return store.listReminders(value.minPriority);}
      }),
      defineTool({
        name:"assistant.reminder.snooze",
        description:"Snooze a reminder by a duration in milliseconds.",
        capability:"assistant.local",
        input:z.object({id,durationMs:z.number().int().positive().describe("Milliseconds; 10 minutes is 600000")}),
        async execute(value){
          return {ok:store.snoozeReminder(value.id,value.durationMs)};
        }
      }),
      defineTool({
        name:"assistant.reminder.complete",
        description:"Mark a reminder complete.",
        capability:"assistant.local",
        input:z.object({id}),
        async execute(value){
          return {ok:store.completeReminder(value.id)};
        }
      }),
      defineTool({
        name:"assistant.reminder.priority",
        description:"Change a reminder's priority.",
        capability:"assistant.local",
        input:z.object({id,priority}),
        async execute(value){
          return {ok:store.setReminderPriority(value.id,value.priority)};
        }
      }),
      defineTool({
        name:"assistant.reminder.delete",
        description:"Delete a reminder.",
        capability:"assistant.local",
        input:z.object({id}),
        async execute(value){
          return {ok:store.deleteReminder(value.id)};
        }
      }),
      defineTool({
        name:"assistant.note.create",
        description:"Create a local note. The body may use Markdown.",
        capability:"assistant.local",
        input:z.object({title:z.string().min(1),body:z.string().default(""),tags:z.array(z.string()).default([]),pinned:z.boolean().default(false)}),
        async execute(value){
          const note=store.createNote(value.title,value.body,value.tags) as {id:number};
          return value.pinned ? store.updateNote(note.id,{pinned:true}) : note;
        }
      }),
      defineTool({
        name:"assistant.note.update",
        description:"Edit a note: its title, body, tags or pin. Give append to add text to the end of the body.",
        capability:"assistant.local",
        input:z.object({
          id,
          title:z.string().min(1).optional(),
          body:z.string().optional(),
          append:z.string().optional().describe("Text to add to the end of the body"),
          tags:z.array(z.string()).optional().describe("Replaces the tags"),
          addTags:z.array(z.string()).optional(),
          removeTags:z.array(z.string()).optional(),
          pinned:z.boolean().optional()
        }),
        async execute(value){
          const note=store.updateNote(value.id,value);
          if(!note) throw new Error(`No note ${value.id}`);
          return note;
        }
      }),
      defineTool({
        name:"assistant.note.search",
        description:"Search notes by words in their title or body, and/or by tag.",
        capability:"assistant.local",
        input:z.object({query:z.string().optional(),tag:z.string().optional(),pinnedOnly:z.boolean().default(false)}),
        async execute(value){return store.searchNotes(value);}
      }),
      defineTool({
        name:"assistant.note.pin",
        description:"Pin a note to the top, or unpin it.",
        capability:"assistant.local",
        input:z.object({id,pinned:z.boolean().default(true)}),
        async execute(value){
          const note=store.updateNote(value.id,{pinned:value.pinned});
          if(!note) throw new Error(`No note ${value.id}`);
          return note;
        }
      }),
      defineTool({
        name:"assistant.note.delete",
        description:"Delete a note.",
        capability:"assistant.local",
        input:z.object({id}),
        async execute(value){return {ok:store.deleteNote(value.id)};}
      }),
      defineTool({
        name:"assistant.note.export",
        description:"Export notes as one Markdown document, optionally only those with a tag.",
        capability:"assistant.local",
        input:z.object({tag:z.string().optional()}),
        async execute(value){return {markdown:store.exportNotesMarkdown(value.tag)};}
      }),
      {
        name:"assistant.note.list",
        description:"Read saved notes, pinned ones first.",
        capability:"assistant.local",
        async execute(){return store.listNotes();}
      },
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
      defineTool({
        name:"assistant.list.lists",
        description:"Name every list and how many items each has.",
        capability:"assistant.local",
        input:z.object({}),
        async execute(){return store.listLists();}
      }),
      defineTool({
        name:"assistant.list.remove",
        description:"Remove an item from a list, by its ID or by its text.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1),id:id.optional(),text:z.string().optional()})
          .refine((value)=>value.id!==undefined || value.text,{message:"Give the item's id or text"}),
        async execute(value){
          const removed=store.removeListItem(value.list,value.id ?? value.text!);
          if(!removed) throw new Error(`Nothing like that on the ${value.list} list`);
          return {ok:true,removed};
        }
      }),
      defineTool({
        name:"assistant.list.check",
        description:"Tick (or untick) an item on a list.",
        capability:"assistant.local",
        input:z.object({id,checked:z.boolean().default(true)}),
        async execute(value){return {ok:store.checkListItem(value.id,value.checked)};}
      }),
      defineTool({
        name:"assistant.list.clear_checked",
        description:"Remove the ticked items from a list.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1)}),
        async execute(value){return {removed:store.clearChecked(value.list)};}
      }),
      defineTool({
        name:"assistant.list.delete",
        description:"Delete a whole list and its items.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1)}),
        async execute(value){return {ok:store.deleteList(value.list)};}
      }),
      defineTool({
        name:"assistant.list.share",
        description:"Get a list as plain text or Markdown, ready to paste into a message.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1),format:z.enum(["text","markdown"]).default("text"),includeChecked:z.boolean().default(false)}),
        async execute(value){
          return {list:value.list,format:value.format,text:store.listAsText(value.list,value.format,value.includeChecked)};
        }
      }),
      defineTool({
        name:"assistant.list.read_aloud",
        description:"Read a list out loud on the voice satellites.",
        capability:"assistant.local",
        input:z.object({list:z.string().min(1),device:z.string().optional().describe("Satellite name; leave out for all")}),
        async execute(value){
          const text=store.listAsSpeech(value.list);
          if(events) announce(events,{text,device:value.device ?? null,chime:false});
          return {ok:Boolean(events),text};
        }
      })
    ]
  };
}
