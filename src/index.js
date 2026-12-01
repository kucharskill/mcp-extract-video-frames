import { stat, mkdir, readFile, writeFile, readdir, rm, rename } from "node:fs/promises";
import { basename, resolve, join, parse } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { loadConfig } from "./config.js";
import { timelineSchema } from "./options.js";
import { frameFilter, renderSelectedFrames } from "./frames.js";
import { buildTimeline } from "./timeline.js";
import { runFfmpeg } from "./ffmpeg.js";
export { defaults, optionsSchema, timelineSchema } from "./options.js";
export { loadConfig } from "./config.js";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function probe(input, signal) {
  try {
    const result = await runFfmpeg(["-loglevel","info","-i",input,"-map","0:V:0","-frames:v","1","-an","-f","null","-"], {signal});
    const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(result.stderr);
    if (match) return Number(match[1])*3600 + Number(match[2])*60 + Number(match[3]);
    const decoded = await runFfmpeg(["-loglevel","error","-i",input,"-map","0:V:0","-an","-progress","pipe:1","-f","null","-"], {signal});
    const times = [...decoded.stdout.matchAll(/^out_time_us=(\d+)/gm)].map(value=>Number(value[1])/1e6);
    const duration = Math.max(...times);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Could not determine video duration.");
    return duration;
  } catch (error) {
    if (/matches no streams|does not contain any stream/i.test(error.stderr ?? "")) throw new Error("No video stream was found in the input file.");
    throw error;
  }
}
async function cached(directory, identity) {
  try {
    const manifest = JSON.parse(await readFile(join(directory,"manifest.json"),"utf8"));
    if (manifest.identity !== identity || manifest.status !== "complete" || !Array.isArray(manifest.frames)) return null;
    for (const frame of manifest.frames) {
      if (basename(frame.file) !== frame.file || !/^frame-[\d-]+\.png$/.test(frame.file)) return null;
      const image = await stat(join(directory,frame.file));
      if (!image.isFile() || !image.size) return null;
    }
    return {directory,manifest:join(directory,"manifest.json"),count:manifest.frames.length,status:manifest.frames.length?"complete":"no_frames",timestamps:"original",cached:true,log:join(directory,"ffmpeg.log"),settings:manifest.settings};
  } catch { return null; }
}
export async function extractFrames(file, { outputDir, timeline, signal, envFile, ...overrides } = {}) {
  signal?.throwIfAborted();
  const input = resolve(file), source = await stat(input,{bigint:true});
  if (!source.isFile()) throw new Error("Expected a local video file.");
  const options = loadConfig(overrides,{envFile});
  const supplied = timeline === undefined ? null : timelineSchema.parse(timeline);
  const {version} = JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
  const identity = hash({version,input,size:String(source.size),mtime:String(source.mtimeNs),options,timeline:supplied});
  const stem = parse(input).name.replace(/[^\p{L}\p{N}._-]/gu,"_").slice(0,100) || "video";
  const directory = outputDir ? resolve(outputDir) : join(tmpdir(),"extract-video-frames",stem+"--"+hash(input).slice(0,12),identity.slice(0,24));
  if (directory === input) throw new Error("Output directory cannot be the source file.");
  const hit = await cached(directory,identity);
  if (hit) { signal?.throwIfAborted(); return hit; }
  signal?.throwIfAborted();
  await mkdir(directory,{recursive:true});
  const lock = join(directory,".lock");
  try { await mkdir(lock); } catch(error) { if(error.code==="EEXIST")throw new Error("An extraction lock already exists in "+directory+". Check for an active process before removing a stale lock.");throw error; }
  const log = join(directory,"ffmpeg.log"), marker = join(directory,"run.json");
  const scanFile = join(directory,"scan.raw"), script = join(directory,"scan-filter.txt");
  let owned = false;
  try {
    const secondHit = await cached(directory,identity);
    if(secondHit)return secondHit;
    let previous;
    try{previous=JSON.parse(await readFile(marker,"utf8"));}catch{}
    const entries = (await readdir(directory)).filter(name=>name!==".lock");
    if(entries.length && previous?.identity!==identity)throw new Error("Output directory contains files from a different run. Choose an empty directory.");
    owned = true;
    for(const name of entries)if(/^(?:frame-[\d-]+\.png|sample-\d+\.png|scan\.raw|scan-filter\.txt|render-filter\.txt|manifest\.json)$/.test(name))await rm(join(directory,name),{force:true});
    await writeFile(marker,JSON.stringify({identity,source:input,startedAt:new Date().toISOString()})+"\n");
    const duration = await probe(input,signal);
    const retained = supplied ?? buildTimeline(duration,[],0);
    if(retained.originalSeconds > duration + 0.1)throw new Error("Timeline extends beyond the source video duration.");
    const settings = frameFilter(retained,options);
    await writeFile(script,`[0:V:0]${settings.filter},scale=96:96:force_original_aspect_ratio=decrease,format=gray,pad=96:96:(ow-iw)/2:(oh-ih)/2,showinfo=checksum=0[frames]`);
    const scanned = await runFfmpeg(["-loglevel","info","-y","-i",input,"-/filter_complex",script,"-map","[frames]","-fps_mode","passthrough","-threads","1","-f","rawvideo",scanFile],{signal});
    await writeFile(log,scanned.stderr);
    const result = await renderSelectedFrames(input,directory,retained,{...options,signal},scanFile,scanned.stderr,settings);
    const manifest = result.count ? JSON.parse(await readFile(result.manifest,"utf8")) : {source:input,timestamps:"original",settings:options,frames:[]};
    Object.assign(manifest,{identity,status:"complete",sourceIdentity:{size:String(source.size),mtimeNs:String(source.mtimeNs)},originalSeconds:retained.originalSeconds,retainedSeconds:retained.compactSeconds});
    const temporary = join(directory,"manifest-"+randomUUID()+".tmp");
    await writeFile(temporary,JSON.stringify(manifest,null,2)+"\n");
    await rename(temporary,join(directory,"manifest.json"));
    return {...result,manifest:join(directory,"manifest.json"),timestamps:"original",cached:false,log,settings:manifest.settings};
  } catch(error) {
    if (owned) await writeFile(log,error.stderr || error.stack || error.message).catch(()=>{});
    throw error;
  } finally {
    if (owned) { await rm(script,{force:true});await rm(scanFile,{force:true}); }
    await rm(lock,{recursive:true,force:true});
  }
}
