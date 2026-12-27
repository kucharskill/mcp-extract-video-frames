# Extract Video Frames

Turn local videos into a small, configurable set of PNG screenshots for slide
references, illustrated notes, and visual review.

```sh
npx -y --prefer-online mcp-extract-video-frames@latest recording.mp4 --frame-max-count 40
npx -y --prefer-online mcp-extract-video-frames@latest --help
```

The command returns JSON containing the output directory, manifest path, saved
count, selection settings, cache status, and FFmpeg log path. Images are prepared
for later inspection; extraction does not interpret their content.

Requires Node.js 22.18+. FFmpeg is downloaded automatically when needed; a system
installation is optional. Update checks occur at most once every 24 hours.
Set `FFMPEG_PREFERRED_RUNTIME=cached` to prefer a downloaded copy, or `local` to
prefer a system installation. Both fall back to the latest runtime if unavailable.
Set `FFMPEG_OFFLINE=true` to disable network access, and `FFMPEG_CACHE_DIR` to
choose its cache directory. FFmpeg has its own licenses.

## JavaScript

```sh
npm install mcp-extract-video-frames
```

```js
import { extractFrames } from 'mcp-extract-video-frames';

const result = await extractFrames('/recordings/lecture.mp4', {
  frameMode: 'changes',
  frameMaxCount: 80,
  frameMaxHeight: 1080,
});
console.log(result.directory, result.manifest, result.count);
```

Optional `outputDir` selects an explicit output directory. Otherwise artifacts are
stored in an identifiable folder under the operating system temporary directory.
Pass an AbortSignal as `signal` to cancel extraction.

## MCP

```json
{
  "mcpServers": {
    "extract-video-frames": {
      "command": "npx",
      "args": ["-y", "--prefer-online", "mcp-extract-video-frames@latest"]
    }
  }
}
```

> [!TIP]
> To reduce duplicate and orphaned MCP processes and avoid filling the AI model’s context with unused tool definitions in applications such as Codex and Claude Code, we recommend using [MCP Hub Launcher](https://github.com/kucharskill/MCPHubLauncher) on Windows x64.
>
> It combines lightweight, on-demand tool discovery with [MCPHub](https://github.com/samanhappy/mcphub) for centralized server management, shared connections, on-demand startup, and automatic shutdown of idle stdio servers.

When you start the server with `npx -y --prefer-online` and an `@latest` package reference, npm checks for the latest version. A running server keeps its current version until you restart it.

Clients requiring a Windows executable path can use `npx.cmd`.
The `extract_frames` tool takes an absolute `file` path and the same frame settings
as the JavaScript API. Each setting describes its configured default in discovery.
With no file argument, the CLI starts MCP over stdio; `mcp` is also an explicit
subcommand. A running server uses its installed version until restarted.

## Selection and defaults

| Option | Default | Purpose |
| --- | --- | --- |
| frameMode | changes | Adaptive visual selection, or interval for evenly distributed images |
| frameIntervalSeconds | 0 | Candidate spacing; 0 chooses automatically |
| frameMaxCount | 120 | Maximum images across the whole retained video |
| frameMaxHeight | 1080 | Maximum PNG height, without upscaling |
| frameChangeThreshold | 4.5 | Nearby grayscale similarity threshold; higher treats more images as duplicates |

Adaptive selection allocates a budget across the complete video, favoring visual
activity and local changes. Static footage can produce a single image. The limit
is an upper bound, not a cutoff that discards the end of the video. Interval mode
spreads its limited selection over the full candidate timeline.

Candidate scanning is bounded to about 20,000 frames. A short change between
samples can be missed; moving overlays can produce extra images. Selection is a
visual heuristic, not semantic slide recognition or a guarantee of completeness.

## Configuration

Invocation settings override process environment, then the selected env file,
then built-in defaults. An optional `.env` in the working directory is loaded by
default. Use `--env-file /path/to/.env`, `EXTRACT_VIDEO_FRAMES_ENV_FILE`, or the
library's `envFile` option to select another file. Explicit missing files are errors.

| Variable | Default |
| --- | --- |
| EXTRACT_VIDEO_FRAMES_FRAME_MODE | changes |
| EXTRACT_VIDEO_FRAMES_FRAME_INTERVAL_SECONDS | 0 |
| EXTRACT_VIDEO_FRAMES_FRAME_MAX_COUNT | 120 |
| EXTRACT_VIDEO_FRAMES_FRAME_MAX_HEIGHT | 1080 |
| EXTRACT_VIDEO_FRAMES_FRAME_CHANGE_THRESHOLD | 4.5 |

## Timestamps and output

PNG names use `frame-HH-MM-SS-mmm-NNNN.png`. The manifest preserves precise source
seconds, sampled compact seconds, selection settings, and source identity. These
are recording-relative timestamps, not meeting wall-clock times. Sources are not
modified, and matching completed runs are reused while their images still exist.
Missing images cause regeneration. Operating system temporary files can be removed
at any time; copy selected images into permanent notes when needed.

For integrations that remove parts of a recording, pass an optional `timeline`:

```js
const timeline = {
  originalSeconds: 100,
  compactSeconds: 40,
  segments: [
    { originalStart: 0, originalEnd: 20, compactStart: 0, compactEnd: 20 },
    { originalStart: 80, originalEnd: 100, compactStart: 20, compactEnd: 40 },
  ],
};
```

Frames are extracted from retained source intervals; filenames and `sourceSeconds`
refer to the original recording. `compactSeconds` records the corresponding time
after removal. CLI users can supply a timeline JSON with `--timeline-file`.

An existing output directory from a different run is rejected. An active or stale
`.lock` blocks writes; check that no extraction is running before removing a stale
lock. Failed runs are not cached as complete. Read `ffmpeg.log` for media errors.

## License

MIT.
