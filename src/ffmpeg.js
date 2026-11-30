import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveBinary } from "mcp-ffmpeg-runtime";
const execute = promisify(execFile);
let runtime;
export async function runFfmpeg(args, { signal } = {}) {
  signal?.throwIfAborted();
  runtime ??= resolveBinary("ffmpeg").catch(error => { runtime = undefined; throw error; });
  const { command } = await runtime;
  signal?.throwIfAborted();
  return execute(command, ["-nostdin", "-hide_banner", "-nostats", ...args], {
    windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024, signal,
  });
}
