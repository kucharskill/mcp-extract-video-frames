import { execFile } from "node:child_process";
import { resolveBinary } from "mcp-ffmpeg-runtime";
let runtime;
export async function runFfmpeg(args, { signal } = {}) {
  signal?.throwIfAborted();
  runtime ??= resolveBinary("ffmpeg").catch(error => { runtime = undefined; throw error; });
  const { command } = await runtime;
  signal?.throwIfAborted();
  return new Promise((done, reject) => {
    let failure, result;
    const child = execFile(command, ["-nostdin", "-hide_banner", "-nostats", ...args], {
      windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024, signal,
    }, (error, stdout, stderr) => {
      if (error) failure = Object.assign(error, { stdout, stderr });
      result = { stdout, stderr };
    });
    child.once("close", () => failure ? reject(failure) : done(result));
  });
}
