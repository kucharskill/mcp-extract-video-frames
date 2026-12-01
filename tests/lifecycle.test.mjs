import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { resolveBinary, settings } from "mcp-ffmpeg-runtime";

async function fixture({ cold = false } = {}) {
  await mkdir(".tmp", { recursive: true });
  const directory = await mkdtemp(resolve(".tmp", "lifecycle-"));
  const file = join(directory, "source.mkv");
  if (!cold) {
    const { command } = await resolveBinary("ffmpeg");
    execFileSync(command, ["-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=10:duration=6", "-c:v", "mpeg4", file], { stdio: "pipe" });
  }
  const trace = join(directory, "children.jsonl"), preload = join(directory, "guard.mjs");
  await writeFile(preload, `
    import cp from 'node:child_process';
    import {basename} from 'node:path';
    import {appendFileSync} from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    const record=value=>appendFileSync(process.env.TEST_TRACE,JSON.stringify(value)+'\\n');
    const forbidden=()=>{record({event:'forbidden'});throw new Error('Nested process or package launch is forbidden');};
    const execute=cp.execFile;
    cp.execFile=(command,args,options,callback)=>{
      if(!/^ffmpeg(?:\\.exe)?$/i.test(basename(command)))return forbidden();
      const scan=args.includes('rawvideo');
      if(scan&&process.env.TEST_SLOW==='true'){args=[...args];args.splice(args.indexOf('-i'),0,'-re');}
      const child=execute(command,args,options,callback);
      record({event:'started',pid:child.pid,scan});
      child.once('close',()=>record({event:'closed',pid:child.pid}));
      if(scan&&process.env.TEST_INTERRUPT==='true')setTimeout(()=>process.emit('SIGTERM'),100);
      return child;
    };
    cp.spawn=cp.spawnSync=cp.exec=cp.execSync=cp.execFileSync=forbidden;
    syncBuiltinESMExports();
    globalThis.fetch=()=>{throw new Error('Network access is forbidden');};
  `);
  const env = { ...process.env, TEMP: directory, TMP: directory, TMPDIR: directory,
    FFMPEG_OFFLINE: "true", FFMPEG_CACHE_DIR: cold ? join(directory, "empty-cache") : settings().cacheDir,
    TEST_TRACE: trace };
  delete env.FFMPEG_PREFERRED_RUNTIME;
  return { directory, file, trace, preload, env };
}
async function events(fixture) {
  return (await readFile(fixture.trace, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map(JSON.parse);
}
async function until(check) {
  const end = Date.now() + 7000;
  while (Date.now() < end) { if (await check()) return; await delay(25); }
  assert.fail("Timed out waiting for operation cleanup");
}
async function cleaned(fixture, output) {
  const trace = await events(fixture);
  assert.ok(trace.every(event => event.event !== "forbidden"));
  const started = trace.filter(event => event.event === "started");
  const closed = new Set(trace.filter(event => event.event === "closed").map(event => event.pid));
  const locked = await stat(join(output, ".lock")).then(() => true, () => false);
  return started.length > 0 && started.every(event => closed.has(event.pid)) && !locked;
}
async function connect(fixture, extra = {}) {
  const client = new Client({ name: "same-installation-test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ["--import", pathToFileURL(fixture.preload).href, resolve("bin/mcp.js")],
    env: { ...fixture.env, ...extra }, stderr: "pipe" });
  await client.connect(transport);
  return client;
}

test("offline MCP discovery matches CLI without any subprocess or runtime cache", async () => {
  const f = await fixture({ cold: true });
  let client;
  try {
    const manifest = JSON.parse(execFileSync(process.execPath, ["--import", pathToFileURL(f.preload).href, "bin/cli.js", "--tool-manifest"], { env: f.env, encoding: "utf8" }));
    client = await connect(f, { npm_command: "exec" });
    const result = await client.listTools();
    assert.deepEqual(result.tools, manifest.tools);
    assert.equal(client.getServerVersion().version, manifest.serverInfo.version);
    assert.deepEqual(await events(f), []);
    assert.equal(await stat(f.env.FFMPEG_CACHE_DIR).then(() => true, () => false), false);
  } finally { await client?.close(); await rm(f.directory, { recursive: true, force: true }); }
});

test("MCP and CLI share real extraction and validation with only native FFmpeg children", async () => {
  const f = await fixture();
  let client;
  try {
    const output = join(f.directory, "shared-output");
    const expected = JSON.parse(execFileSync(process.execPath, ["--import", pathToFileURL(f.preload).href, "bin/cli.js", f.file, "--output-dir", output, "--frame-mode", "interval", "--frame-max-count", "3"], { env: f.env, encoding: "utf8" }));
    client = await connect(f, { npm_command: "exec" });
    const result = await client.callTool({ name: "extract_frames", arguments: { file: f.file, outputDir: output, frameMode: "interval", frameMaxCount: 3 } });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.cached, true);
    assert.equal(result.structuredContent.manifest, expected.manifest);
    assert.equal(result.structuredContent.count, expected.count);
    const invalid = { name: "extract_frames", arguments: { file: f.file, frameMaxCount: 0 } };
    const cliError = JSON.parse(execFileSync(process.execPath, ["--import", pathToFileURL(f.preload).href, "bin/cli.js", "--execute-tool"], { env: f.env, input: JSON.stringify({ protocol: 1, ...invalid }), encoding: "utf8" }));
    const mcpError = await client.callTool(invalid);
    assert.deepEqual(mcpError, cliError);
    const nativeOutput = join(f.directory, "mcp-output");
    const actual = await client.callTool({ name: "extract_frames", arguments: { file: f.file, outputDir: nativeOutput, frameMode: "interval", frameMaxCount: 2 } });
    assert.equal(actual.structuredContent.count, 2);
    await until(() => cleaned(f, nativeOutput));
  } finally { await client?.close(); await rm(f.directory, { recursive: true, force: true }); }
});

for (const mode of ["cancel", "disconnect"]) {
  test(`MCP ${mode} stops active FFmpeg and releases output lock`, async () => {
    const f = await fixture();
    let client;
    try {
      client = await connect(f, { TEST_SLOW: "true" });
      const output = join(f.directory, "interrupted"), controller = new AbortController();
      const pending = client.callTool({ name: "extract_frames", arguments: { file: f.file, outputDir: output, frameMode: "interval", frameMaxCount: 2 } }, { signal: controller.signal });
      pending.catch(() => {});
      await until(async () => (await events(f)).some(event => event.event === "started" && event.scan));
      if (mode === "cancel") controller.abort(); else await client.close();
      await assert.rejects(pending);
      await until(() => cleaned(f, output));
      assert.equal(await stat(join(output, "manifest.json")).then(() => true, () => false), false);
      if (mode === "cancel") assert.equal((await client.listTools()).tools[0].name, "extract_frames");
    } finally { await client?.close(); await rm(f.directory, { recursive: true, force: true }); }
  });
}

test("CLI interruption stops active FFmpeg before exiting", async () => {
  const f = await fixture();
  try {
    const output = join(f.directory, "cli-interrupted");
    assert.throws(() => execFileSync(process.execPath, ["--import", pathToFileURL(f.preload).href, "bin/cli.js", f.file, "--output-dir", output], {
      env: { ...f.env, TEST_SLOW: "true", TEST_INTERRUPT: "true" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }), error => error.status === 143);
    assert.equal(await cleaned(f, output), true);
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});
