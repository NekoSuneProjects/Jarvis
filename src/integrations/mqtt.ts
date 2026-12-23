import fs from "node:fs";
import mqtt, { type MqttClient } from "mqtt";
import type { EventBus } from "../events/event-bus.js";
import type { JarvisIntegration, IntegrationHealth, IntegrationState } from "./types.js";

export interface MqttTlsOptions {
  /** Path to a CA certificate, for a broker with its own certificate authority. */
  ca?: string;
  /** Client certificate and key paths, for brokers that want mutual TLS. */
  cert?: string;
  key?: string;
  /** false accepts any certificate. Only for testing. */
  rejectUnauthorized?: boolean;
}

export interface MqttOptions {
  url: string;
  username?: string;
  password?: string;
  tls?: MqttTlsOptions;
  /** Gets a retained "offline" last will, so others see when Jarvis drops off. */
  statusTopic?: string;
}

export class MqttIntegration implements JarvisIntegration {
  readonly id = "mqtt";
  readonly name = "MQTT";
  readonly capabilities = ["mqtt.publish", "mqtt.subscribe"];
  readonly mock: boolean = false;
  state: IntegrationState = "disconnected";
  private client?: MqttClient;
  private readonly connectedHooks: Array<() => void | Promise<void>> = [];

  constructor(private readonly options:MqttOptions, protected readonly events:EventBus) {}

  async connect(): Promise<void> {
    if (!this.options.url) {
      this.state="disabled";
      return;
    }
    this.state="connecting";
    // A retry must not leave the previous client reconnecting in the background.
    this.client?.end(true);
    this.client=undefined;
    let tls:ReturnType<MqttIntegration["tlsOptions"]>;
    try{
      tls=this.tlsOptions();
    }catch(error){
      this.state="error";
      throw error;
    }

    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{
        this.state="error";
        reject(new Error("MQTT connection timed out"));
      },15000);
      const client=mqtt.connect(this.options.url,{
        username:this.options.username || undefined,
        password:this.options.password || undefined,
        reconnectPeriod:2000,
        ...tls,
        ...(this.options.statusTopic
          ? {will:{topic:this.options.statusTopic,payload:Buffer.from("offline"),retain:true,qos:1 as const}}
          : {})
      });
      this.client=client;

      const onError=(error:Error)=>{
        clearTimeout(timer);
        this.state="error";
        reject(error);
      };

      client.once("error",onError);
      client.once("connect",()=>{
        clearTimeout(timer);
        client.off("error",onError);
        this.state="connected";
        resolve();
      });
      client.on("message",(topic,payload)=>{
        this.events.publish("mqtt.message",{topic,payload:payload.toString("utf8")});
      });
      client.on("connect",()=>{
        this.state="connected";
        this.connected();
      });
      client.on("reconnect",()=>{this.state="connecting";});
      client.on("close",()=>{if(this.state!=="disabled") this.state="disconnected";});
    });
  }

  private tlsOptions(){
    const tls=this.options.tls ?? {};
    const read=(file?:string)=>file?fs.readFileSync(file):undefined;
    return {
      ...(tls.ca?{ca:read(tls.ca)}:{}),
      ...(tls.cert?{cert:read(tls.cert)}:{}),
      ...(tls.key?{key:read(tls.key)}:{}),
      ...(tls.rejectUnauthorized===false?{rejectUnauthorized:false}:{})
    };
  }

  /** Runs after every successful connect, reconnects included. */
  onConnected(hook:()=>void|Promise<void>):void{
    this.connectedHooks.push(hook);
  }

  protected connected():void{
    for(const hook of this.connectedHooks) void Promise.resolve().then(hook).catch(()=>{});
  }

  async disconnect(): Promise<void> {
    if (!this.client) return;
    await new Promise<void>((resolve,reject)=>this.client!.end(false,{},(error)=>error?reject(error):resolve()));
    this.state="disconnected";
  }

  async health(): Promise<IntegrationHealth> {
    return {ok:this.state==="connected",detail:this.state};
  }

  publish(topic:string,payload:string,options:{retain?:boolean;qos?:0|1|2}={}):Promise<void>{
    if(!this.client?.connected) throw new Error("MQTT is not connected");
    return new Promise((resolve,reject)=>{
      this.client!.publish(topic,payload,options,(error)=>error?reject(error):resolve());
    });
  }

  subscribe(topic:string,qos:0|1|2=0):Promise<void>{
    if(!this.client?.connected) throw new Error("MQTT is not connected");
    return new Promise((resolve,reject)=>{
      this.client!.subscribe(topic,{qos},(error)=>error?reject(error):resolve());
    });
  }
}

/** MQTT topic filter matching, with + for one level and # for the rest. */
export function mqttTopicMatches(pattern:string,topic:string):boolean{
  const p=pattern.split("/");
  const t=topic.split("/");
  for(let i=0;i<p.length;i++){
    if(p[i]==="#") return true;
    if(t[i]===undefined) return false;
    if(p[i]!=="+" && p[i]!==t[i]) return false;
  }
  return p.length===t.length;
}
