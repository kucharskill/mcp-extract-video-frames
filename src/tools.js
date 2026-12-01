import { z } from "zod";
import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.js";
import { optionFields, timelineSchema } from "./options.js";
import { extractFrames } from "./index.js";

const packageInfo = JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));

function tool(defaults){
  return {
    name:"extract_frames",
    description:"Extract PNG screenshots from a local video for slide references, illustrated notes, or later review. Adaptive selection favors visual changes across the entire retained video. Images are not interpreted. Returns an output directory, manifest, and frame count. Candidate sampling can miss brief changes.",
    inputSchema:z.strictObject({
      file:z.string().min(1).describe("Absolute path to a local video file."),
      outputDir:z.string().min(1).optional().describe("Optional output directory; defaults to an identifiable folder in the operating system temporary directory."),
      timeline:timelineSchema.optional().describe("Optional retained-interval timeline. Frames are sampled from retained source intervals and named using original recording times."),
      frameMode:optionFields.frameMode.optional().describe(`Configured default: ${defaults.frameMode}. changes uses an adaptive budget and visual deduplication; interval spreads images evenly.`),
      frameIntervalSeconds:optionFields.frameIntervalSeconds.optional().describe(`Configured default: ${defaults.frameIntervalSeconds}. Candidate spacing in seconds; 0 is automatic.`),
      frameMaxCount:optionFields.frameMaxCount.optional().describe(`Configured default: ${defaults.frameMaxCount}. Maximum images across the whole retained video, not a cutoff at the beginning.`),
      frameMaxHeight:optionFields.frameMaxHeight.optional().describe(`Configured default: ${defaults.frameMaxHeight}. Maximum PNG height without upscaling.`),
      frameChangeThreshold:optionFields.frameChangeThreshold.optional().describe(`Configured default: ${defaults.frameChangeThreshold}. Nearby grayscale similarity threshold; higher treats more images as duplicates.`),
    }),
  };
}
export async function getToolManifest(){
  const {name,version,description}=packageInfo;
  const definition=tool(loadConfig());
  return {protocol:1,serverInfo:{name,version,title:"Extract Video Frames",description},tools:[{...definition,inputSchema:z.toJSONSchema(definition.inputSchema,{target:"draft-7"})}]};
}
export async function executeTool(name,args,{signal}={}){
  try{
    if(name!=="extract_frames")throw new Error("Unknown tool: "+name);
    const {file,...options}=tool(loadConfig()).inputSchema.parse(args);
    const result=await extractFrames(file,{...options,signal});
    return{content:[{type:"text",text:JSON.stringify(result)}],structuredContent:result};
  }catch(error){return{isError:true,content:[{type:"text",text:JSON.stringify({message:error.message})}]};}
}
