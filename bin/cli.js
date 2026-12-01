#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Command, Option } from "commander";
import { executeTool as executeDefinedTool } from "../src/tools.js";
import { defaults } from "../src/options.js";
const {version} = JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
async function withCancellation(operation, worker = false) {
  const controller = new AbortController();
  const interrupt = code => () => {
    process.exitCode = code;
    controller.abort(new DOMException("Operation was cancelled.", "AbortError"));
    if (worker) process.stdin.destroy(controller.signal.reason);
  };
  const sigint = interrupt(130), sigterm = interrupt(143);
  process.once("SIGINT", sigint); process.once("SIGTERM", sigterm);
  try { return await operation(controller.signal); }
  finally { process.off("SIGINT", sigint); process.off("SIGTERM", sigterm); }
}
const program = new Command().name("mcp-extract-video-frames").version(version)
  .description("Extract adaptive video screenshots to PNG images and a timestamp manifest.")
  .argument("[file]","Local video path")
  .option("--env-file <path>","Load explicit environment defaults")
  .option("--output-dir <path>","Output directory; otherwise use the operating system temporary directory")
  .option("--timeline-file <path>","Retained-interval timeline JSON; filenames use original recording times")
  .addOption(new Option("--frame-mode <mode>",`Selection mode (default: ${defaults.frameMode})`).choices(["changes","interval"]))
  .option("--frame-interval-seconds <seconds>","Candidate spacing; 0 selects automatically",Number)
  .option("--frame-max-count <count>","Maximum image count over the whole retained video",Number)
  .option("--frame-max-height <pixels>","Maximum PNG height without upscaling",Number)
  .option("--frame-change-threshold <value>","Near-duplicate similarity threshold",Number)
  .option("--tool-manifest","Print tool catalog and JSON Schemas")
  .option("--execute-tool","Execute a JSON tool request read from stdin")
  .action(async(file,{toolManifest,executeTool,envFile,timelineFile,outputDir,...options})=>{
    if(envFile)process.env.EXTRACT_VIDEO_FRAMES_ENV_FILE=resolve(envFile);
    if(toolManifest){const {getToolManifest}=await import("../src/tools.js");console.log(JSON.stringify(await getToolManifest()));return;}
    if(executeTool){const {serveExecution}=await import("../src/cli-protocol.js");await withCancellation(signal => serveExecution({signal}), true);return;}
    if(!file){await import("./mcp.js");return;}
    try{
      const timeline=timelineFile?JSON.parse(await readFile(timelineFile,"utf8")):undefined;
      const result = await withCancellation(signal => executeDefinedTool("extract_frames",{file,...options,outputDir,timeline},{signal}));
      if (result.isError) {
        console.error(result.content[0].text); process.exitCode ||= 1;
      } else console.log(JSON.stringify(result.structuredContent,null,2));
    }catch(error){console.error(JSON.stringify({message:error.message}));process.exitCode=1;}
  });
program.command("mcp").description("Start the MCP server over stdio").action(async()=>{if(program.opts().envFile)process.env.EXTRACT_VIDEO_FRAMES_ENV_FILE=resolve(program.opts().envFile);await import("./mcp.js");});
await program.parseAsync();
