process.env.JARVIS_DATA_DIR="C:/Users/Chisd/AppData/Local/Temp/claude/s/287058851034/scratchpad/size";
const {createServer}=await import("./src/server.js");
const a=await createServer({id:"x",async chat(){throw 1},async health(){return{ok:true}}} as any);
const t=(await a.inject("/api/v1/tools")).json().tools;
console.log("TOOLS",t.length,"noparams",t.filter((x:any)=>!x.parameters).length,"chars",JSON.stringify(t.map((x:any)=>({type:"function",function:{name:x.name,description:x.description,parameters:x.parameters}}))).length);
await a.close();
