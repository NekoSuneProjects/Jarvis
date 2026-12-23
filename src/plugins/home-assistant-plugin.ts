import { z } from "zod";
import type { HomeAssistantIntegration } from "../integrations/home-assistant.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const entityOf=(domain:string|string[])=>{
  const domains=([] as string[]).concat(domain);
  return z.string().min(1)
    .refine((id)=>domains.includes(id.split(".")[0]),{message:`Use a ${domains.join(" or ")} entity, such as ${domains[0]}.living_room`})
    .describe(`A ${domains.join(" or ")} entity ID, such as ${domains[0]}.living_room`);
};

type EntityState={entity_id:string;state:string;attributes?:Record<string,unknown>;last_changed?:string};

const summary=(entity:EntityState)=>({
  entityId:entity.entity_id,
  name:entity.attributes?.friendly_name ?? entity.entity_id,
  state:entity.state,
  ...(entity.attributes?.unit_of_measurement?{unit:entity.attributes.unit_of_measurement}:{}),
  ...(entity.attributes?.device_class?{deviceClass:entity.attributes.device_class}:{}),
  ...(entity.last_changed?{lastChanged:entity.last_changed}:{})
});

const MEDIA_ACTIONS={
  play:"media_play",
  pause:"media_pause",
  play_pause:"media_play_pause",
  stop:"media_stop",
  next:"media_next_track",
  previous:"media_previous_track",
  volume:"volume_set",
  mute:"volume_mute",
  unmute:"volume_mute",
  turn_on:"turn_on",
  turn_off:"turn_off"
} as const;

const ALARM_ACTIONS={
  arm_home:"alarm_arm_home",
  arm_away:"alarm_arm_away",
  arm_night:"alarm_arm_night",
  arm_vacation:"alarm_arm_vacation",
  disarm:"alarm_disarm",
  trigger:"alarm_trigger"
} as const;

export function createHomeAssistantPlugin(homeAssistant:HomeAssistantIntegration):JarvisPlugin{
  const states=async ()=>(await homeAssistant.states()) as EntityState[];
  const byDomain=async (...domains:string[])=>(await states()).filter((entity)=>domains.includes(entity.entity_id.split(".")[0]));

  return {
    id:"home-assistant",
    name:"Home Assistant",
    version:"0.2.0",
    description:"Read and control Home Assistant devices, areas, lights, climate, scenes, scripts, automations, media players, alarm panels and presence.",
    configured:()=>homeAssistant.state!=="disabled",
    tools:[
      defineTool({
        name:"home_assistant.test",
        description:"Test the Home Assistant connection and report its version and response time.",
        capability:"smart-home.read",
        input:z.object({}),
        async execute(){return homeAssistant.testConnection();}
      }),
      defineTool({
        name:"home_assistant.states",
        description:"List Home Assistant entity states, optionally only one domain such as light or sensor.",
        capability:"smart-home.read",
        input:z.object({domain:z.string().optional().describe("Such as light, switch, sensor or climate")}),
        async execute(value){
          return value.domain ? byDomain(value.domain) : states();
        }
      }),
      defineTool({
        name:"home_assistant.state",
        description:"Read one Home Assistant entity state.",
        capability:"smart-home.read",
        input:z.object({entityId:z.string().min(1)}),
        async execute(value){return homeAssistant.entityState(value.entityId);}
      }),
      defineTool({
        name:"home_assistant.areas",
        description:"List Home Assistant areas (rooms) with the devices and entities in each.",
        capability:"smart-home.read",
        input:z.object({}),
        async execute(){return homeAssistant.areas();}
      }),
      defineTool({
        name:"home_assistant.devices",
        description:"List Home Assistant devices with their maker, model, area and entities.",
        capability:"smart-home.read",
        input:z.object({area:z.string().optional().describe("Only devices in this area, by name")}),
        async execute(value){
          const devices=await homeAssistant.devices();
          if(!value.area) return devices;
          const area=value.area.toLowerCase();
          return devices.filter((device)=>String(device.area ?? "").toLowerCase()===area);
        }
      }),
      defineTool({
        name:"home_assistant.sensors",
        description:"Read Home Assistant sensor values, such as temperature, humidity, doors or motion.",
        capability:"smart-home.read",
        input:z.object({
          deviceClass:z.string().optional().describe("Such as temperature, humidity, door, motion or power"),
          query:z.string().optional().describe("Part of the sensor's name or entity ID")
        }),
        async execute(value){
          const query=value.query?.toLowerCase();
          return (await byDomain("sensor","binary_sensor"))
            .filter((entity)=>!value.deviceClass || entity.attributes?.device_class===value.deviceClass)
            .filter((entity)=>!query || `${entity.entity_id} ${entity.attributes?.friendly_name ?? ""}`.toLowerCase().includes(query))
            .map(summary);
        }
      }),
      defineTool({
        name:"home_assistant.presence",
        description:"Who is home: Home Assistant people and tracked devices, and where they are.",
        capability:"smart-home.read",
        input:z.object({}),
        async execute(){
          const people=(await byDomain("person","device_tracker")).map(summary);
          return {people,anyoneHome:people.some((person)=>person.state==="home")};
        }
      }),
      defineTool({
        name:"home_assistant.turn_on",
        description:"Turn on a Home Assistant entity, optionally with service data.",
        capability:"smart-home.control",
        input:z.object({entityId:z.string().min(1),data:z.record(z.unknown()).default({})}),
        async execute(value){return homeAssistant.turnOn(value.entityId,value.data);}
      }),
      defineTool({
        name:"home_assistant.turn_off",
        description:"Turn off a Home Assistant entity.",
        capability:"smart-home.control",
        input:z.object({entityId:z.string().min(1)}),
        async execute(value){return homeAssistant.turnOff(value.entityId);}
      }),
      defineTool({
        name:"home_assistant.light.set",
        description:"Set a light's brightness, colour or colour temperature (and turn it on).",
        capability:"smart-home.control",
        input:z.object({
          entityId:entityOf("light"),
          brightnessPct:z.number().min(0).max(100).optional().describe("0-100"),
          color:z.string().optional().describe("A colour name such as red or warm white, or a hex code such as #ff8800"),
          colorTempKelvin:z.number().int().min(1000).max(12000).optional().describe("Such as 2700 for warm or 6500 for cool"),
          transition:z.number().min(0).max(300).optional().describe("Seconds")
        }),
        async execute(value){
          const data:Record<string,unknown>={};
          if(value.brightnessPct!==undefined) data.brightness_pct=value.brightnessPct;
          if(value.colorTempKelvin!==undefined) data.color_temp_kelvin=value.colorTempKelvin;
          if(value.transition!==undefined) data.transition=value.transition;
          if(value.color){
            const hex=/^#?([0-9a-f]{6})$/i.exec(value.color.trim());
            if(hex) data.rgb_color=[0,2,4].map((i)=>parseInt(hex[1].slice(i,i+2),16));
            else data.color_name=value.color.trim().toLowerCase().replace(/\s+/g,"");
          }
          if(value.brightnessPct===0) return homeAssistant.turnOff(value.entityId);
          return homeAssistant.turnOn(value.entityId,data);
        }
      }),
      defineTool({
        name:"home_assistant.climate.set",
        description:"Set a thermostat's target temperature and optionally its mode.",
        capability:"smart-home.control",
        input:z.object({
          entityId:entityOf("climate"),
          temperature:z.number().min(-20).max(60).optional(),
          hvacMode:z.enum(["off","heat","cool","heat_cool","auto","dry","fan_only"]).optional()
        }),
        async execute(value){
          if(value.temperature===undefined && !value.hvacMode) throw new Error("Give a temperature or an hvacMode");
          const results=[];
          if(value.hvacMode && value.temperature===undefined){
            results.push(await homeAssistant.callService("climate","set_hvac_mode",{entity_id:value.entityId,hvac_mode:value.hvacMode}));
          }
          if(value.temperature!==undefined){
            results.push(await homeAssistant.callService("climate","set_temperature",{
              entity_id:value.entityId,
              temperature:value.temperature,
              ...(value.hvacMode?{hvac_mode:value.hvacMode}:{})
            }));
          }
          return results.flat();
        }
      }),
      defineTool({
        name:"home_assistant.scene.activate",
        description:"Activate a Home Assistant scene.",
        capability:"smart-home.control",
        input:z.object({entityId:entityOf("scene")}),
        async execute(value){return homeAssistant.callService("scene","turn_on",{entity_id:value.entityId});}
      }),
      defineTool({
        name:"home_assistant.script.run",
        description:"Run a Home Assistant script, optionally with variables.",
        capability:"smart-home.control",
        input:z.object({entityId:entityOf("script"),variables:z.record(z.unknown()).default({})}),
        async execute(value){
          return homeAssistant.callService("script","turn_on",{
            entity_id:value.entityId,
            ...(Object.keys(value.variables).length?{variables:value.variables}:{})
          });
        }
      }),
      defineTool({
        name:"home_assistant.scripts",
        description:"List Home Assistant scripts and scenes that can be run.",
        capability:"smart-home.read",
        input:z.object({}),
        async execute(){return (await byDomain("script","scene")).map(summary);}
      }),
      defineTool({
        name:"home_assistant.automations",
        description:"List Home Assistant automations, whether each is on, and when it last ran.",
        capability:"smart-home.read",
        input:z.object({}),
        async execute(){
          return (await byDomain("automation")).map((entity)=>({
            ...summary(entity),
            enabled:entity.state==="on",
            lastTriggered:entity.attributes?.last_triggered ?? null
          }));
        }
      }),
      defineTool({
        name:"home_assistant.automation.trigger",
        description:"Run a Home Assistant automation's actions now.",
        capability:"smart-home.control",
        input:z.object({
          entityId:entityOf("automation"),
          skipCondition:z.boolean().default(true).describe("Run even if its conditions do not pass")
        }),
        async execute(value){
          return homeAssistant.callService("automation","trigger",{entity_id:value.entityId,skip_condition:value.skipCondition});
        }
      }),
      defineTool({
        name:"home_assistant.automation.enable",
        description:"Turn a Home Assistant automation on or off.",
        capability:"smart-home.control",
        input:z.object({entityId:entityOf("automation"),enabled:z.boolean()}),
        async execute(value){
          return homeAssistant.callService("automation",value.enabled?"turn_on":"turn_off",{entity_id:value.entityId});
        }
      }),
      defineTool({
        name:"home_assistant.media_player",
        description:"Control a Home Assistant media player: play, pause, stop, skip, volume or mute.",
        capability:"smart-home.control",
        input:z.object({
          entityId:entityOf("media_player"),
          action:z.enum(Object.keys(MEDIA_ACTIONS) as [keyof typeof MEDIA_ACTIONS,...Array<keyof typeof MEDIA_ACTIONS>]),
          volume:z.number().min(0).max(100).optional().describe("0-100, for the volume action")
        }),
        async execute(value){
          const data:Record<string,unknown>={entity_id:value.entityId};
          if(value.action==="volume"){
            if(value.volume===undefined) throw new Error("Give a volume from 0 to 100");
            data.volume_level=value.volume/100;
          }
          if(value.action==="mute" || value.action==="unmute") data.is_volume_muted=value.action==="mute";
          return homeAssistant.callService("media_player",MEDIA_ACTIONS[value.action],data);
        }
      }),
      defineTool({
        name:"home_assistant.alarm_panel",
        description:"Arm or disarm a Home Assistant alarm panel.",
        capability:"smart-home.control",
        input:z.object({
          entityId:entityOf("alarm_control_panel"),
          action:z.enum(Object.keys(ALARM_ACTIONS) as [keyof typeof ALARM_ACTIONS,...Array<keyof typeof ALARM_ACTIONS>]),
          code:z.string().optional().describe("The panel's code, if it needs one")
        }),
        async execute(value){
          return homeAssistant.callService("alarm_control_panel",ALARM_ACTIONS[value.action],{
            entity_id:value.entityId,
            ...(value.code?{code:value.code}:{})
          });
        }
      }),
      defineTool({
        name:"home_assistant.call_service",
        description:"Call an arbitrary Home Assistant domain service with structured data.",
        capability:"smart-home.control",
        input:z.object({domain:z.string().min(1),service:z.string().min(1),data:z.record(z.unknown()).default({})}),
        async execute(value){return homeAssistant.callService(value.domain,value.service,value.data);}
      })
    ]
  };
}
