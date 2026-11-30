import { z } from "zod";

export const defaults = Object.freeze({
  frameMode: "changes", frameIntervalSeconds: 0, frameMaxCount: 120,
  frameMaxHeight: 1080, frameChangeThreshold: 4.5,
});
export const optionFields = {
  frameMode: z.enum(["changes", "interval"]),
  frameIntervalSeconds: z.number().min(0).max(3600),
  frameMaxCount: z.int().min(1).max(1000),
  frameMaxHeight: z.int().min(64).max(2160),
  frameChangeThreshold: z.number().positive().max(255),
};
export const optionsSchema = z.strictObject(optionFields);
export const timelineSchema = z.object({
  originalSeconds: z.number().positive(), compactSeconds: z.number().positive(),
  segments: z.array(z.object({
    originalStart: z.number().nonnegative(), originalEnd: z.number().positive(),
    compactStart: z.number().nonnegative(), compactEnd: z.number().positive(),
  })).min(1),
}).passthrough().superRefine((timeline, context) => {
  let originalEnd = 0, compactEnd = 0;
  for (const segment of timeline.segments) {
    if (segment.originalStart < originalEnd || segment.originalEnd <= segment.originalStart
      || Math.abs(segment.compactStart - compactEnd) > 1e-6
      || Math.abs((segment.originalEnd - segment.originalStart) - (segment.compactEnd - segment.compactStart)) > 1e-6) {
      context.addIssue({code:"custom",message:"Timeline segments must preserve duration and have contiguous compact times."});
    }
    originalEnd = segment.originalEnd; compactEnd = segment.compactEnd;
  }
  if (originalEnd > timeline.originalSeconds + 1e-6 || Math.abs(compactEnd - timeline.compactSeconds) > 1e-6) {
    context.addIssue({code:"custom",message:"Timeline duration does not match its segments."});
  }
});
