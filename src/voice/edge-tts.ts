import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { runProcess } from "../utils/process.js";
import type { TtsProvider, TtsRequest } from "./types.js";

export interface EdgeVoice {
  Name?:string;
  ShortName?:string;
  Gender?:string;
  Locale?:string;
  SuggestedCodec?:string;
  FriendlyName?:string;
}

export class EdgeTtsProvider implements TtsProvider {
  readonly id="edge";
  private resolved?:string;
  private checked?:{at:number;ok:Promise<boolean>};

  /** @param fallbacks Other edge-tts programs to try, such as the one in the voice satellite's Python environment. */
  constructor(private readonly fallbacks:string[]=[]){}

  /** EDGE_TTS_BIN if it runs, else the first fallback that exists. */
  private async bin():Promise<string>{
    if(this.resolved) return this.resolved;
    for(const candidate of [config.edgeTts.bin,...this.fallbacks]){
      if(candidate!==config.edgeTts.bin && !(await fs.stat(candidate).then(()=>true,()=>false))) continue;
      const ok=await runProcess(candidate,["--version"],{timeoutMs:8000}).then((r)=>r.code===0,()=>false);
      if(ok) return (this.resolved=candidate);
    }
    return config.edgeTts.bin;
  }

  /** Whether edge-tts runs. Starting Python takes seconds, so the answer is kept for five minutes. */
  async available():Promise<boolean>{
    if(this.checked && Date.now()-this.checked.at<300_000) return this.checked.ok;
    this.checked={at:Date.now(),ok:this.check()};
    return this.checked.ok;
  }

  private async check():Promise<boolean>{
    try{
      const result=await runProcess(await this.bin(),["--version"],{timeoutMs:8000});
      return result.code===0;
    }catch{
      return false;
    }
  }

  async voices():Promise<EdgeVoice[]>{
    const result=await runProcess(await this.bin(),["--list-voices"],{timeoutMs:30000});
    if(result.code!==0) throw new Error(result.stderr || "Unable to list Edge TTS voices");

    // Python edge-tts prints a fixed-column table. Parse it conservatively.
    const lines=result.stdout.split(/\r?\n/).map((line)=>line.trim()).filter(Boolean);
    const voices:EdgeVoice[]=[];
    for(const line of lines){
      const match=line.match(/^([a-z]{2,3}-[A-Z]{2,3}-\S+Neural)\s+(Male|Female)\s+(.+)$/);
      if(match){
        voices.push({
          ShortName:match[1],
          Gender:match[2],
          FriendlyName:match[3],
          Locale:match[1].split("-").slice(0,2).join("-")
        });
      }
    }
    return voices;
  }

  async synthesize(request:TtsRequest):Promise<{outputPath:string;voice:string}>{
    await fs.mkdir(path.dirname(path.resolve(request.outputPath)),{recursive:true});

    const voice=request.voice ?? config.edgeTts.voice;
    const rate=request.rate ?? config.edgeTts.rate;
    const pitch=request.pitch ?? config.edgeTts.pitch;
    const volume=request.volume ?? "+0%";

    const bin=await this.bin();
    const run=(name:string)=>runProcess(bin,[
      `--text=${request.text}`,
      "--voice",name,
      `--rate=${rate}`,
      `--pitch=${pitch}`,
      `--volume=${volume}`,
      "--write-media",request.outputPath
    ],{timeoutMs:120000});

    let result=await run(voice);
    // A voice can be withdrawn or mistyped: try the fallback voice before giving up.
    const fallback=config.edgeTts.fallbackVoice;
    if(result.code!==0 && fallback && fallback!==voice){
      const first=result.stderr.trim() || `Edge TTS exited with ${result.code}`;
      result=await run(fallback);
      if(result.code!==0){
        throw new Error(`${first}; fallback voice ${fallback}: ${result.stderr.trim() || `exited with ${result.code}`}`);
      }
      return {outputPath:request.outputPath,voice:fallback};
    }

    if(result.code!==0){
      throw new Error(result.stderr || `Edge TTS exited with ${result.code}`);
    }

    return {outputPath:request.outputPath,voice};
  }
}
