import dotenv from "dotenv";
import { resolve } from "node:path";
import { defaults, optionsSchema } from "./options.js";

const variables = {
  frameMode: "FRAME_MODE", frameIntervalSeconds: "FRAME_INTERVAL_SECONDS",
  frameMaxCount: "FRAME_MAX_COUNT", frameMaxHeight: "FRAME_MAX_HEIGHT",
  frameChangeThreshold: "FRAME_CHANGE_THRESHOLD",
};
export function loadConfig(overrides = {}, { env = process.env, envFile } = {}) {
  const environment = { ...env };
  const explicit = envFile ?? environment.EXTRACT_VIDEO_FRAMES_ENV_FILE;
  const path = explicit ?? resolve(".env");
  if (path) {
    const result = dotenv.config({path:resolve(path),processEnv:environment,quiet:true});
    if (result.error && (explicit || result.error.code !== "ENOENT")) throw result.error;
  }
  const settings = {};
  for (const [option, suffix] of Object.entries(variables)) {
    const value = environment["EXTRACT_VIDEO_FRAMES_" + suffix];
    if (value !== undefined) {
      if (!String(value).trim()) throw new Error("EXTRACT_VIDEO_FRAMES_" + suffix + " must not be empty.");
      settings[option] = option === "frameMode" ? value : Number(value);
    }
  }
  return optionsSchema.parse({...defaults,...settings,...Object.fromEntries(Object.entries(overrides).filter(([,v])=>v!==undefined))});
}
