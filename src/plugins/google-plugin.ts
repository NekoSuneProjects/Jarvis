import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { GoogleIntegration } from "../integrations/google.js";
import { workspacePath } from "../utils/workspace-path.js";
import type { TokenSource } from "../security/oauth.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createGooglePlugin(auth:TokenSource):JarvisPlugin{
  const google=new GoogleIntegration(auth);
  return {
    id:"google",
    name:"Google",
    version:"0.2.0",
    description:"Gmail, Google Calendar and Google Drive using a configured OAuth access token.",
    configured:()=>google.configured,
    tools:[
      defineTool({
        name:"gmail.search",
        description:"Search Gmail messages.",
        capability:"communication.read",
        input:z.object({query:z.string().default(""),limit:z.number().int().min(1).max(100).default(20)}),
        async execute(value){
          return google.gmailSearch(value.query,value.limit);
        }
      }),
      defineTool({
        name:"gmail.message",
        description:"Read one Gmail message by ID.",
        capability:"communication.read",
        input:z.object({id:z.string().min(1)}),
        async execute(value){
          return google.gmailMessage(value.id);
        }
      }),
      {
        name:"gmail.labels",
        description:"List Gmail labels.",
        capability:"communication.read",
        async execute(){return google.gmailLabels();}
      },
      defineTool({
        name:"gmail.send_raw",
        description:"Send an RFC822 email through Gmail, optionally in an existing thread.",
        capability:"communication.send",
        input:z.object({raw:z.string().min(1).describe("Full RFC822 message: To and Subject headers, a blank line, then the body"),threadId:z.string().optional()}),
        async execute(value){
          return google.gmailSend(value.raw,value.threadId);
        }
      }),
      defineTool({
        name:"gmail.draft_raw",
        description:"Create a Gmail draft from RFC822 content.",
        capability:"communication.send",
        input:z.object({raw:z.string().min(1).describe("Full RFC822 message: To and Subject headers, a blank line, then the body"),threadId:z.string().optional()}),
        async execute(value){
          return google.gmailDraft(value.raw,value.threadId);
        }
      }),
      defineTool({
        name:"gmail.modify",
        description:"Add/remove Gmail labels, including UNREAD and INBOX for read/archive workflows.",
        capability:"communication.send",
        input:z.object({
            id:z.string().min(1),
            addLabelIds:z.array(z.string()).default([]),
            removeLabelIds:z.array(z.string()).default([])
          }),
        async execute(value){
          return google.gmailModify(value.id,value.addLabelIds,value.removeLabelIds);
        }
      }),
      defineTool({
        name:"gmail.delete",
        description:"Permanently delete a Gmail message.",
        capability:"communication.send",
        input:z.object({id:z.string().min(1)}),
        async execute(value){
          await google.gmailDelete(value.id);
          return {ok:true};
        }
      }),
      defineTool({
        name:"gmail.label.create",
        description:"Create a Gmail label.",
        capability:"communication.send",
        input:z.object({name:z.string().min(1)}),
        async execute(value){
          return google.gmailCreateLabel(value.name);
        }
      }),
      {
        name:"calendar.list",
        description:"List Google Calendars.",
        capability:"calendar.read",
        async execute(){return google.calendarList();}
      },
      defineTool({
        name:"calendar.events",
        description:"Read upcoming Google Calendar events.",
        capability:"calendar.read",
        input:z.object({
            calendarId:z.string().default("primary"),
            timeMin:z.string().datetime().optional(),
            limit:z.number().int().min(1).max(100).default(20)
          }),
        async execute(value){
          return google.calendarEvents(value.calendarId,value.timeMin ?? new Date().toISOString(),value.limit);
        }
      }),
      defineTool({
        name:"calendar.create",
        description:"Create a Google Calendar event.",
        capability:"calendar.write",
        input:z.object({calendarId:z.string().default("primary"),event:z.record(z.unknown())}),
        async execute(value){
          return google.calendarCreate(value.calendarId,value.event);
        }
      }),
      defineTool({
        name:"calendar.update",
        description:"Patch an existing Google Calendar event.",
        capability:"calendar.write",
        input:z.object({
            calendarId:z.string().default("primary"),
            eventId:z.string().min(1),
            event:z.record(z.unknown())
          }),
        async execute(value){
          return google.calendarUpdate(value.calendarId,value.eventId,value.event);
        }
      }),
      defineTool({
        name:"calendar.delete",
        description:"Delete a Google Calendar event.",
        capability:"calendar.write",
        input:z.object({
            calendarId:z.string().default("primary"),
            eventId:z.string().min(1)
          }),
        async execute(value){
          await google.calendarDelete(value.calendarId,value.eventId);
          return {ok:true};
        }
      }),
      defineTool({
        name:"calendar.free_busy",
        description:"Query busy ranges for one or more Google Calendars.",
        capability:"calendar.read",
        input:z.object({
            timeMin:z.string().datetime(),
            timeMax:z.string().datetime(),
            calendarIds:z.array(z.string()).min(1).default(["primary"])
          }),
        async execute(value){
          return google.calendarFreeBusy(value.timeMin,value.timeMax,value.calendarIds);
        }
      }),
      defineTool({
        name:"drive.search",
        description:"Search/list Google Drive files.",
        capability:"drive.read",
        input:z.object({query:z.string().optional(),limit:z.number().int().min(1).max(100).default(50)}),
        async execute(value){
          return google.driveFiles(value.query,value.limit);
        }
      }),
      defineTool({
        name:"drive.file",
        description:"Read Google Drive file metadata.",
        capability:"drive.read",
        input:z.object({id:z.string().min(1)}),
        async execute(value){
          return google.driveFile(value.id);
        }
      }),
      defineTool({
        name:"drive.download",
        description:"Download a binary Drive file into the Jarvis workspace.",
        capability:"drive.read",
        input:z.object({id:z.string().min(1),path:z.string().min(1)}),
        async execute(value){
          const target=workspacePath(value.path);
          await fs.mkdir(path.dirname(target),{recursive:true});
          const bytes=await google.driveDownload(value.id);
          if(!(bytes instanceof ArrayBuffer)) throw new Error("Drive returned non-binary content");
          await fs.writeFile(target,Buffer.from(bytes));
          return {ok:true,path:value.path};
        }
      }),
      defineTool({
        name:"drive.upload",
        description:"Upload a Jarvis workspace file to Google Drive.",
        capability:"drive.write",
        input:z.object({
            path:z.string().min(1),
            name:z.string().optional(),
            mimeType:z.string().default("application/octet-stream"),
            parentId:z.string().optional()
          }),
        async execute(value){
          const source=workspacePath(value.path);
          const bytes=await fs.readFile(source);
          return google.driveUpload(
            value.name ?? path.basename(source),
            bytes,
            value.mimeType,
            value.parentId
          );
        }
      }),
      defineTool({
        name:"drive.folder.create",
        description:"Create a Google Drive folder.",
        capability:"drive.write",
        input:z.object({name:z.string().min(1),parentId:z.string().optional()}),
        async execute(value){
          return google.driveCreateFolder(value.name,value.parentId);
        }
      }),
      defineTool({
        name:"drive.rename",
        description:"Rename a Google Drive file or folder.",
        capability:"drive.write",
        input:z.object({id:z.string().min(1),name:z.string().min(1)}),
        async execute(value){
          return google.driveRename(value.id,value.name);
        }
      }),
      defineTool({
        name:"drive.move",
        description:"Move a Google Drive item to another parent folder.",
        capability:"drive.write",
        input:z.object({
            id:z.string().min(1),
            newParentId:z.string().min(1),
            oldParentIds:z.array(z.string()).default([])
          }),
        async execute(value){
          return google.driveMove(value.id,value.newParentId,value.oldParentIds);
        }
      }),
      defineTool({
        name:"drive.delete",
        description:"Delete a Google Drive file or folder.",
        capability:"drive.write",
        input:z.object({id:z.string().min(1)}),
        async execute(value){
          await google.driveDelete(value.id);
          return {ok:true};
        }
      })
    ]
  };
}
