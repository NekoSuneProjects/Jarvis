import dgram from "node:dgram";
import net from "node:net";
import { z } from "zod";
import type { JarvisDatabase } from "../storage/database.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

function magicPacket(mac:string){
  const clean=mac.replace(/[:-]/g,"");
  if(!/^[0-9a-fA-F]{12}$/.test(clean)) throw new Error("Invalid MAC address");
  const macBytes=Buffer.from(clean,"hex");
  return Buffer.concat([Buffer.alloc(6,0xff),...Array.from({length:16},()=>macBytes)]);
}

async function send(mac:string,address:string,port:number){
  const socket=dgram.createSocket("udp4");
  const packet=magicPacket(mac);
  await new Promise<void>((resolve,reject)=>{
    socket.bind(()=>{
      socket.setBroadcast(true);
      socket.send(packet,port,address,(error)=>{
        socket.close();
        error?reject(error):resolve();
      });
    });
    socket.once("error",reject);
  });
}


const PROBE_PORTS=[22,80,443,445,3389,5900,8080];

/**
 * Whether a host answers on the network. Any TCP answer counts, even a refused
 * connection, so this needs no ping permission and works the same on every platform.
 */
export async function isReachable(host:string,ports:number[]=PROBE_PORTS,timeoutMs=1500):Promise<{online:boolean;port?:number}>{
  const probe=(port:number)=>new Promise<number>((resolve,reject)=>{
    const socket=net.connect({host,port});
    const done=(answered:boolean)=>{
      socket.destroy();
      if(answered) resolve(port);
      else reject(new Error("no answer"));
    };
    socket.setTimeout(timeoutMs,()=>done(false));
    socket.once("connect",()=>done(true));
    socket.once("error",(error:NodeJS.ErrnoException)=>done(error.code==="ECONNREFUSED"));
  });
  try{
    return {online:true,port:await Promise.any(ports.map(probe))};
  }catch{
    return {online:false};
  }
}

async function waitOnline(host:string,seconds:number,ports?:number[]){
  const end=Date.now()+seconds*1000;
  const started=Date.now();
  while(Date.now()<end){
    const result=await isReachable(host,ports);
    if(result.online) return {...result,afterSeconds:Math.round((Date.now()-started)/1000)};
    await new Promise((resolve)=>setTimeout(resolve,2000));
  }
  return {online:false};
}

const macAddress = z.string().regex(/^([0-9a-fA-F]{2}[:-]?){5}[0-9a-fA-F]{2}$/, "Use a MAC address such as 00:11:22:33:44:55");

export function createWolPlugin(database:JarvisDatabase):JarvisPlugin{
  const list=()=>database.db.prepare("SELECT name,mac,address,port,host FROM wol_targets ORDER BY name COLLATE NOCASE").all() as Array<{name:string;mac:string;address:string;port:number;host:string|null}>;
  const find=(name:string)=>list().find((target)=>target.name.toLowerCase()===name.trim().toLowerCase());

  return {
    id:"wake-on-lan",
    name:"Wake-on-LAN",
    version:"0.2.0",
    tools:[
      defineTool({
        name:"network.wol",
        description:"Wake a computer with Wake-on-LAN: a saved device name or a MAC address.",
        capability:"network.wol",
        input:z.object({
          device:z.string().optional().describe("Saved device name"),
          mac:z.string().optional(),
          address:z.string().default("255.255.255.255"),
          port:z.number().int().min(1).max(65535).default(9),
          host:z.string().optional().describe("Its IP or hostname, to check it came online"),
          waitSeconds:z.number().int().min(0).max(600).default(0).describe("Wait up to this long for it to come online")
        }),
        async execute(value){
          const saved=value.device?find(value.device):undefined;
          if(value.device && !saved) throw new Error(`No saved device called "${value.device}"`);
          const mac=saved?.mac ?? value.mac;
          if(!mac) throw new Error("Give a saved device name or a MAC address");
          await send(mac,saved?.address ?? value.address,saved?.port ?? value.port);
          const host=value.host ?? saved?.host ?? undefined;
          if(!value.waitSeconds || !host) return {ok:true,device:saved?.name ?? null,mac};
          return {ok:true,device:saved?.name ?? null,mac,host,...(await waitOnline(host,value.waitSeconds))};
        }
      }),
      defineTool({
        name:"network.wol.status",
        description:"Check whether a saved Wake-on-LAN device, or any host, is online.",
        capability:"network.read",
        input:z.object({
          device:z.string().optional().describe("Saved device name"),
          host:z.string().optional().describe("IP or hostname"),
          ports:z.array(z.number().int().min(1).max(65535)).optional().describe("TCP ports to try")
        }),
        async execute(value){
          const saved=value.device?find(value.device):undefined;
          if(value.device && !saved) throw new Error(`No saved device called "${value.device}"`);
          const host=value.host ?? saved?.host;
          if(!host) throw new Error(saved?`Save a host for ${saved.name} first`:"Give a host or a saved device name");
          return {device:saved?.name ?? null,host,...(await isReachable(host,value.ports))};
        }
      }),
      defineTool({
        name:"network.wol.devices",
        description:"List devices saved for Wake-on-LAN.",
        capability:"network.read",
        input:z.object({}),
        async execute(){return list();}
      }),
      defineTool({
        name:"network.wol.save",
        description:"Save a device for Wake-on-LAN under a name, such as gaming pc.",
        capability:"network.wol",
        input:z.object({
          name:z.string().min(1),
          mac:macAddress,
          address:z.string().default("255.255.255.255").describe("Broadcast address of its network"),
          port:z.number().int().min(1).max(65535).default(9),
          host:z.string().optional().describe("Its IP or hostname, to check when it is online")
        }),
        async execute(value){
          magicPacket(value.mac);
          database.db.prepare(
            `INSERT INTO wol_targets (name,mac,address,port,host,created_at) VALUES (?,?,?,?,?,?)
             ON CONFLICT(name) DO UPDATE SET mac=excluded.mac,address=excluded.address,port=excluded.port,host=excluded.host`
          ).run(value.name.trim(),value.mac.toUpperCase().replace(/-/g,":"),value.address,value.port,value.host ?? null,new Date().toISOString());
          return find(value.name);
        }
      }),
      defineTool({
        name:"network.wol.remove",
        description:"Forget a saved Wake-on-LAN device.",
        capability:"network.wol",
        input:z.object({name:z.string().min(1)}),
        async execute(value){
          const changes=database.db.prepare("DELETE FROM wol_targets WHERE name=? COLLATE NOCASE").run(value.name.trim()).changes;
          if(!changes) throw new Error(`No saved device called "${value.name}"`);
          return {ok:true};
        }
      })
    ]
  };
}
