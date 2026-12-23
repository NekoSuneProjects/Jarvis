import { z } from "zod";
import type { AssistantStore } from "../assistant/store.js";
import type { EventBus } from "../events/event-bus.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createNotificationsPlugin(store:AssistantStore,events:EventBus):JarvisPlugin{
  return {
    id:"notifications",
    name:"Notifications",
    version:"0.1.0",
    description:"Persistent Jarvis notification center.",
    tools:[
      {
        name:"notifications.send",
        description:"Create a Jarvis notification visible to connected clients.",
        capability:"notifications.send",
        parameters:{
          type:"object",
          properties:{
            title:{type:"string"},
            body:{type:"string"},
            priority:{type:"string",enum:["low","normal","high","critical"]},
            source:{type:"string"}
          },
          required:["title","body"],
          additionalProperties:false
        },
        async execute(input){
          const value=z.object({
            title:z.string().min(1),
            body:z.string(),
            priority:z.enum(["low","normal","high","critical"]).default("normal"),
            source:z.string().default("jarvis")
          }).parse(input);
          const notification=store.createNotification(
            value.title,value.body,value.priority,value.source
          );
          events.publish("notification.created",notification);
          return notification;
        }
      },
      defineTool({
        name:"notifications.list",
        description:"Read Jarvis notifications, optionally only unread or important ones.",
        capability:"notifications.read",
        input:z.object({
            limit:z.number().int().min(1).max(500).default(100),
            unreadOnly:z.boolean().default(false),
            minPriority:z.enum(["low","normal","high","critical"]).optional().describe("Only this priority and above")
          }),
        async execute(value){
          return store.listNotifications(value.limit,value.unreadOnly,value.minPriority);
        }
      }),
      defineTool({
        name:"notifications.mark_read",
        description:"Mark one notification read or unread.",
        capability:"notifications.read",
        input:z.object({id:z.number().int().positive(),read:z.boolean().default(true)}),
        async execute(value){
          return {ok:store.markNotificationRead(value.id,value.read)};
        }
      }),
      defineTool({
        name:"notifications.read_all",
        description:"Mark every notification read.",
        capability:"notifications.read",
        input:z.object({}),
        async execute(){
          return {marked:store.markAllNotificationsRead()};
        }
      })
    ]
  };
}
