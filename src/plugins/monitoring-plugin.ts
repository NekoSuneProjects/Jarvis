import si from "systeminformation";
import { z } from "zod";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export const monitoringPlugin:JarvisPlugin={
  id:"monitoring",
  name:"System Monitoring",
  version:"0.1.0",
  description:"Cross-platform CPU, RAM, GPU, storage, battery and network monitoring.",
  tools:[
    {
      name:"system.monitor.summary",
      description:"Get a cross-platform system health snapshot including CPU, memory, disks, GPU, battery and network.",
      capability:"system.read",
      parameters:{type:"object",properties:{},additionalProperties:false},
      async execute(){
        const [
          currentLoad,
          cpuTemperature,
          memory,
          filesystems,
          graphics,
          battery,
          networkStats,
          time
        ]=await Promise.all([
          si.currentLoad(),
          si.cpuTemperature(),
          si.mem(),
          si.fsSize(),
          si.graphics(),
          si.battery(),
          si.networkStats(),
          si.time()
        ]);

        return {
          cpu:{
            loadPercent:currentLoad.currentLoad,
            userPercent:currentLoad.currentLoadUser,
            systemPercent:currentLoad.currentLoadSystem,
            temperatureC:cpuTemperature.main,
            coresC:cpuTemperature.cores
          },
          memory:{
            total:memory.total,
            used:memory.used,
            available:memory.available,
            active:memory.active,
            swapTotal:memory.swaptotal,
            swapUsed:memory.swapused
          },
          disks:filesystems.map((disk)=>({
            fs:disk.fs,
            type:disk.type,
            size:disk.size,
            used:disk.used,
            available:disk.available,
            usePercent:disk.use,
            mount:disk.mount
          })),
          gpu:graphics.controllers.map((gpu)=>({
            vendor:gpu.vendor,
            model:gpu.model,
            vramMb:gpu.vram,
            vramDynamic:gpu.vramDynamic,
            utilizationGpu:gpu.utilizationGpu,
            utilizationMemory:gpu.utilizationMemory,
            temperatureGpu:gpu.temperatureGpu,
            memoryTotal:gpu.memoryTotal,
            memoryUsed:gpu.memoryUsed,
            memoryFree:gpu.memoryFree
          })),
          battery:{
            hasBattery:battery.hasBattery,
            percent:battery.percent,
            charging:battery.isCharging,
            acConnected:battery.acConnected,
            timeRemaining:battery.timeRemaining
          },
          network:networkStats.map((item)=>({
            interface:item.iface,
            rxBytes:item.rx_bytes,
            txBytes:item.tx_bytes,
            rxSec:item.rx_sec,
            txSec:item.tx_sec
          })),
          uptimeSeconds:time.uptime
        };
      }
    },
    defineTool({
      name:"system.monitor.part",
      description:"Quick reading of one part of the computer: cpu, memory (RAM), gpu, disk, battery or network.",
      capability:"system.read",
      input:z.object({part:z.enum(["cpu","memory","gpu","disk","battery","network"])}),
      async execute(value){
        const gb=(bytes:number)=>Math.round(bytes/2**30*10)/10;
        switch(value.part){
          case "cpu":{
            const [load,temperature,cpu]=await Promise.all([si.currentLoad(),si.cpuTemperature(),si.cpu()]);
            return {model:`${cpu.manufacturer} ${cpu.brand}`,cores:cpu.cores,loadPercent:Math.round(load.currentLoad),temperatureC:temperature.main};
          }
          case "memory":{
            const memory=await si.mem();
            return {totalGb:gb(memory.total),usedGb:gb(memory.active),availableGb:gb(memory.available),usedPercent:Math.round(memory.active/memory.total*100)};
          }
          case "gpu":{
            const graphics=await si.graphics();
            return graphics.controllers.map((gpu)=>({
              model:gpu.model,
              utilizationPercent:gpu.utilizationGpu ?? null,
              temperatureC:gpu.temperatureGpu ?? null,
              memoryUsedMb:gpu.memoryUsed ?? null,
              memoryTotalMb:gpu.memoryTotal ?? gpu.vram ?? null
            }));
          }
          case "disk":{
            const disks=await si.fsSize();
            return disks.map((disk)=>({mount:disk.mount,sizeGb:gb(disk.size),freeGb:gb(disk.available),usedPercent:Math.round(disk.use)}));
          }
          case "battery":{
            const battery=await si.battery();
            if(!battery.hasBattery) return {hasBattery:false};
            return {percent:battery.percent,charging:battery.isCharging,pluggedIn:battery.acConnected,minutesLeft:battery.timeRemaining>0?battery.timeRemaining:null};
          }
          default:{
            const [stats,interfaces]=await Promise.all([si.networkStats(),si.networkInterfaces()]);
            const list=Array.isArray(interfaces)?interfaces:[interfaces];
            return list.filter((item)=>item.operstate==="up" && !item.internal).map((item)=>{
              const live=stats.find((stat)=>stat.iface===item.iface);
              return {name:item.ifaceName || item.iface,type:item.type,ipv4:item.ip4 || null,speedMbps:item.speed ?? null,
                downloadKBps:live?.rx_sec!=null?Math.round(live.rx_sec/1024):null,uploadKBps:live?.tx_sec!=null?Math.round(live.tx_sec/1024):null};
            });
          }
        }
      }
    }),
    defineTool({
      name:"system.monitor.processes",
      description:"List running processes with CPU and memory usage.",
      capability:"system.read",
      input:z.object({
          limit:z.number().int().min(1).max(500).default(50),
          sort:z.enum(["cpu","memory"]).default("cpu")
        }),
      async execute(value){
        const data=await si.processes();
        const sorted=[...data.list].sort((a,b)=>
          value.sort==="cpu" ? (b.cpu-a.cpu) : (b.mem-a.mem)
        );
        return sorted.slice(0,value.limit).map((process)=>({
          pid:process.pid,
          parentPid:process.parentPid,
          name:process.name,
          command:process.command,
          cpuPercent:process.cpu,
          memoryPercent:process.mem,
          memoryRss:process.memRss,
          state:process.state,
          user:process.user
        }));
      }
    }),
    {
      name:"system.monitor.network",
      description:"Read network interfaces and live traffic statistics.",
      capability:"system.read",
      async execute(){
        const [interfaces,stats]=await Promise.all([
          si.networkInterfaces(),
          si.networkStats()
        ]);
        return {interfaces,stats};
      }
    },
    {
      name:"system.monitor.wifi",
      description:"Read Wi-Fi interfaces/connections when supported by the operating system.",
      capability:"system.read",
      async execute(){
        const [interfaces,connections]=await Promise.all([
          si.wifiInterfaces(),
          si.wifiConnections()
        ]);
        return {interfaces,connections};
      }
    }
  ]
};
