import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getFfmpegCommand } from "./ffmpeg-command.js";
const execute = promisify(execFile);
export async function runFfmpeg(args, { signal } = {}) {
  signal?.throwIfAborted();
  return execute(getFfmpegCommand(), ["-nostdin", "-hide_banner", "-nostats", ...args], {
    windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024, signal,
  });
}
