import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { extractFrames, loadConfig, timelineSchema } from "../src/index.js";
import { resolveBinary } from "mcp-ffmpeg-runtime";
import { describeSample, selectFrames } from "../src/frame-selection.js";
import { originalTime } from "../src/timeline.js";
import { getToolManifest } from "../src/tools.js";
import { balancedSum } from "../src/frames.js";

async function temporary(){await mkdir(".tmp",{recursive:true});return mkdtemp(resolve(".tmp","frames-"));}
let fixtureRuntime;
const ffmpeg = async (args)=>execFileSync((await (fixtureRuntime ??= resolveBinary("ffmpeg"))).command,["-nostdin","-hide_banner","-loglevel","error","-y",...args],{stdio:"pipe"});
async function fixture(directory){
  const file=join(directory,"movie with spaces & unicode-ż.mkv");
  await ffmpeg(["-f","lavfi","-i","testsrc2=size=96x64:rate=10:duration=4","-c:v","mpeg4",file]);
  return file;
}

test("literal percent paths preserve image numbering and never expand environment variables",async()=>{
  const directory=await temporary();
  try{
    for(const name of ["ordinary", "percent %", "percent %PATH%", "spaces and Unicode żółć %PATH%"]){
      const sourceDir=join(directory,name);await mkdir(sourceDir);
      const file=await fixture(sourceDir), outputDir=join(sourceDir,"frames");
      const result=await extractFrames(file,{outputDir,frameMode:"interval",frameMaxCount:4,frameMaxHeight:64});
      assert.equal(result.directory,outputDir);assert.equal(result.manifest,join(outputDir,"manifest.json"));
      assert.equal(result.count,4);
      const manifest=JSON.parse(await readFile(result.manifest,"utf8"));
      assert.equal(manifest.source,file);
      const images=[];
      for(const [index,frame] of manifest.frames.entries()){
        assert.ok(frame.file.endsWith(`-${String(index+1).padStart(4,"0")}.png`));
        const image=await readFile(join(outputDir,frame.file));assert.ok(image.length>0);images.push(image.toString("base64"));
      }
      assert.equal(new Set(images).size,4);
      assert.ok(!(await readdir(outputDir)).some(name=>name.startsWith("sample-")));
    }
  }finally{await rm(directory,{recursive:true,force:true});}
});

test("balanced sums preserve all terms with logarithmic expression depth",()=>{
  assert.equal(balancedSum([]),"0");
  assert.equal(balancedSum(["7"]),"7");
  const expression=balancedSum(Array.from({length:20000},()=>"1"));
  let depth=0, maximum=0;
  for(const character of expression){if(character==="(")maximum=Math.max(maximum,++depth);else if(character===")")depth--;}
  assert.equal(depth,0);assert.ok(maximum<=15);
  assert.equal(Function(`return ${expression}`)(),20000);
});

test("real FFmpeg handles hundreds of retained intervals, offsets and selected indices",async()=>{
  const directory=await temporary();
  try{
    const count=256, file=join(directory,"many-segments.mkv");
    await ffmpeg(["-f","lavfi","-i",`testsrc2=size=64x64:rate=2:duration=${count*2}`,"-c:v","mpeg4",file]);
    const timeline={originalSeconds:count*2,compactSeconds:count,segments:Array.from({length:count},(_,i)=>({originalStart:i*2,originalEnd:i*2+1,compactStart:i,compactEnd:i+1}))};
    const result=await extractFrames(file,{outputDir:join(directory,"output"),frameMode:"interval",frameMaxCount:count,frameMaxHeight:64,frameIntervalSeconds:1,timeline});
    assert.equal(result.count,count);
    const manifest=JSON.parse(await readFile(result.manifest,"utf8"));
    assert.deepEqual(manifest.frames.map(frame=>frame.compactSeconds),Array.from({length:count},(_,i)=>i));
    assert.deepEqual(manifest.frames.map(frame=>frame.sourceSeconds),Array.from({length:count},(_,i)=>i*2));
    assert.match(manifest.frames.at(-1).file,/frame-00-08-30-000-0256.png/);
  }finally{await rm(directory,{recursive:true,force:true});}
});
test("environment defaults, explicit overrides and retained timelines are validated",async()=>{
  const directory=await temporary();
  try{
    const file=join(directory,"settings.env");
    await writeFile(file,"EXTRACT_VIDEO_FRAMES_FRAME_MAX_COUNT=12\nEXTRACT_VIDEO_FRAMES_FRAME_MODE=interval\n");
    assert.equal(loadConfig({}, {env:{EXTRACT_VIDEO_FRAMES_FRAME_MAX_COUNT:"14"},envFile:file}).frameMaxCount,14);
    assert.equal(loadConfig({frameMaxCount:16},{env:{},envFile:file}).frameMaxCount,16);
    assert.equal(loadConfig({}, {env:{},envFile:file}).frameMode,"interval");
    assert.throws(()=>loadConfig({frameMaxCount:0}));
    assert.throws(()=>loadConfig({}, {env:{EXTRACT_VIDEO_FRAMES_FRAME_MAX_HEIGHT:""}}));
    assert.throws(()=>loadConfig({}, {env:{},envFile:join(directory,"absent.env")}));
    assert.equal(timelineSchema.safeParse({originalSeconds:4,compactSeconds:2,segments:[{originalStart:0,originalEnd:1,compactStart:0,compactEnd:1},{originalStart:3,originalEnd:4,compactStart:1,compactEnd:2}]}).success,true);
    assert.equal(timelineSchema.safeParse({originalSeconds:4,compactSeconds:2,segments:[{originalStart:0,originalEnd:1,compactStart:1,compactEnd:2}]}).success,false);
    const manifest=await getToolManifest();
    assert.equal(manifest.tools.length,1);
    assert.equal(manifest.tools[0].name,"extract_frames");
    assert.match(manifest.tools[0].inputSchema.properties.frameMaxCount.description,/120/);
  }finally{await rm(directory,{recursive:true,force:true});}
});
test("adaptive selection covers late activity rather than truncating the beginning",()=>{
  const samples=[];let previous=Buffer.alloc(9216);
  for(let i=0;i<100;i++){const image=Buffer.alloc(9216,i<80?0:(i-79)*10);samples.push({...describeSample(image,previous),index:i,time:i});previous=image;}
  const selected=selectFrames(samples,{frameMode:"changes",frameMaxCount:5,frameChangeThreshold:4.5});
  assert.ok(selected.length<=5);assert.equal(selected[0].index,0);assert.ok(selected.some(frame=>frame.index>=90));
  assert.deepEqual(selectFrames(samples,{frameMode:"interval",frameMaxCount:3}).map(frame=>frame.index),[0,50,99]);
});
test("library extracts bounded PNGs, caches artifacts, repairs missing images and maps original times",async()=>{
  const directory=await temporary();
  try{
    const file=await fixture(directory),before=await readFile(file);
    const output=join(directory,"output");
    const timeline={originalSeconds:4,compactSeconds:2,segments:[{originalStart:0,originalEnd:1,compactStart:0,compactEnd:1},{originalStart:3,originalEnd:4,compactStart:1,compactEnd:2}]};
    const options={outputDir:output,frameMode:"interval",frameMaxCount:4,frameMaxHeight:64,frameIntervalSeconds:.2,timeline};
    const first=await extractFrames(file,options);
    assert.equal(first.count,4);assert.equal(first.cached,false);
    const manifest=JSON.parse(await readFile(first.manifest,"utf8"));
    assert.ok(manifest.frames.at(-1).sourceSeconds>=3.5);
    assert.ok(manifest.frames.every(frame=>frame.sourceSeconds<1||frame.sourceSeconds>=3));
    assert.equal(originalTime(1,timeline),3);
    for(const frame of manifest.frames){assert.match(frame.file,/^frame-\d{2}-\d{2}-\d{2}-\d{3}-\d{4}\.png$/);assert.equal((await readFile(join(output,frame.file))).readUInt32BE(20),64);}
    assert.equal((await extractFrames(file,options)).cached,true);
    await rm(join(output,manifest.frames[0].file));
    assert.equal((await extractFrames(file,options)).cached,false);
    assert.deepEqual(await readFile(file),before);
    assert.ok(!(await readdir(output)).includes(".lock"));
    const protectedDir=join(directory,"protected");await mkdir(protectedDir);await writeFile(join(protectedDir,"scan.raw"),"keep");
    await assert.rejects(extractFrames(file,{outputDir:protectedDir}),/different run/);
    assert.equal(await readFile(join(protectedDir,"scan.raw"),"utf8"),"keep");
    assert.deepEqual((await readdir(protectedDir)).sort(),["scan.raw"]);
    const locked=join(directory,"locked");await mkdir(join(locked,".lock"),{recursive:true});
    await assert.rejects(extractFrames(file,{outputDir:locked}),/lock already exists/);
    const controller=new AbortController();controller.abort();
    await assert.rejects(extractFrames(file,{signal:controller.signal}),/abort/i);
  }finally{await rm(directory,{recursive:true,force:true});}
});
test("CLI and official MCP client share extraction without loading FFmpeg for discovery",async()=>{
  const directory=await temporary();
  try{
    const file=await fixture(directory);
    const cli=JSON.parse(execFileSync(process.execPath,["bin/cli.js",file,"--output-dir",join(directory,"cli"),"--frame-mode","interval","--frame-max-count","3"],{encoding:"utf8"}));
    assert.equal(cli.count,3);
    assert.match(execFileSync(process.execPath,["bin/cli.js","--help"],{encoding:"utf8"}),/--frame-max-count/);
    const client=new Client({name:"frames-test",version:"1"});
    const transport=new StdioClientTransport({command:process.execPath,args:[resolve("bin/mcp.js")],env:{...process.env,TEMP:directory,TMP:directory,TMPDIR:directory,FFMPEG_OFFLINE:"true"},stderr:"pipe"});
    try{
      await client.connect(transport);
      const listed=await client.listTools();
      assert.equal(listed.tools.length,1);assert.equal(listed.tools[0].name,"extract_frames");
      const result=await client.callTool({name:"extract_frames",arguments:{file,outputDir:join(directory,"mcp"),frameMode:"interval",frameMaxCount:2}});
      assert.equal(result.isError,undefined,JSON.stringify(result));assert.equal(result.structuredContent.count,2);
      const bad=await client.callTool({name:"extract_frames",arguments:{file,frameMaxCount:0}});
      assert.equal(bad.isError,true);
    }finally{await client.close();}
  }finally{await rm(directory,{recursive:true,force:true});}
});

test("discovery does not initialize runtime or use network and omitted preference defaults to latest",async()=>{
  const directory=await temporary();
  try{
    const env={...process.env,FFMPEG_CACHE_DIR:join(directory,"unused-runtime-cache")};
    delete env.FFMPEG_PREFERRED_RUNTIME;
    delete env.FFMPEG_PREFER_LOCAL;
    delete env.FFMPEG_OFFLINE;
    const script=`
      import assert from 'node:assert/strict';
      import {existsSync} from 'node:fs';
      globalThis.fetch=()=>{throw new Error('Discovery must not access the network');};
      const runtime=await import('mcp-ffmpeg-runtime');
      assert.equal(runtime.settings().preferredRuntime,'latest');
      const {getToolManifest}=await import('./src/tools.js');
      const manifest=await getToolManifest();
      assert.equal(existsSync(process.env.FFMPEG_CACHE_DIR),false);
      console.log(JSON.stringify({name:manifest.tools[0].name,preferredRuntime:runtime.settings().preferredRuntime}));
    `;
    const result=JSON.parse(execFileSync(process.execPath,["--input-type=module","-e",script],{env,encoding:"utf8"}));
    assert.deepEqual(result,{name:"extract_frames",preferredRuntime:"latest"});
  }finally{await rm(directory,{recursive:true,force:true});}
});
