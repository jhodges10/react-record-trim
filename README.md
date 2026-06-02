# react-record-trim

Screen recording **and** WebCodecs-based video trimming for React — entirely in the browser. No server, no uploads, no ffmpeg.wasm.

- 🎥 **`useScreenRecorder()`** — capture the screen via `getDisplayMedia` + `MediaRecorder`, with status, elapsed time, and the resulting `Blob`.
- ✂️ **`<VideoTrimmer />`** — a self-contained trimmer UI with draggable in/out handles, scrubbing, mute, and frame-accurate WebCodecs re-encoding.
- 🧩 **Headless `trimVideo()`** — trim a recording with no UI at all.
- 📦 **Zero CSS to import** — the component injects its own styles.
- 🪶 Tiny peer surface — only `react` is a peer dependency.

> Extracted and generalized from an internal feedback-widget tool. Trimming uses the browser's native [WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API) API to decode → re-encode only the selected range, so exports are fast and lossless-ish (a single re-encode), not a slow client-side transcode of the whole file.

## Install

```bash
npm install react-record-trim
# or
bun add react-record-trim
```

`react` (>= 18) is a peer dependency.

## Quick start

```tsx
import { useState } from "react";
import {
  useScreenRecorder,
  VideoTrimmer,
  createTrimmerExporter,
  type TrimState,
} from "react-record-trim";

export function Recorder() {
  const recorder = useScreenRecorder();
  const [trim, setTrim] = useState<TrimState | null>(null);

  if (recorder.status === "idle") {
    return <button onClick={recorder.start}>Record screen</button>;
  }

  if (recorder.status === "recording") {
    return (
      <button onClick={recorder.stop}>
        Stop ({recorder.elapsedSeconds}s)
      </button>
    );
  }

  if (recorder.status === "stopped" && recorder.blobUrl) {
    const exportClip = async () => {
      const exporter = createTrimmerExporter(recorder.blobUrl!, trim);
      const blob = await exporter(); // trimmed Blob, ready to upload/download
      // ...
    };
    return (
      <div style={{ height: 420 }}>
        <VideoTrimmer source={recorder.blobUrl} onStateChange={setTrim} />
        <button onClick={exportClip}>Export</button>
      </div>
    );
  }

  return null;
}
```

A full working example lives in [`demo/`](./demo) — run it with `npm run dev`.

## API

### `useScreenRecorder(options?)`

```ts
const recorder = useScreenRecorder({
  mimeType: "video/webm;codecs=vp9", // default
  videoBitsPerSecond: 2_500_000,     // optional bitrate cap
  preferCurrentTab: true,            // hint to pre-select the current tab (Chrome 94+)
});
```

Returns:

| Field | Type | Notes |
|-------|------|-------|
| `status` | `"idle" \| "requesting" \| "recording" \| "stopping" \| "stopped"` | Lifecycle state |
| `elapsedSeconds` | `number` | Seconds recorded so far |
| `blob` | `Blob \| null` | The recording, once `status === "stopped"` |
| `blobUrl` | `string \| null` | Object URL for `blob` (revoked on `reset()`/unmount) |
| `error` | `string \| null` | Permission denied, unsupported, etc. |
| `start()` | `() => Promise<void>` | Prompts for screen share and begins recording |
| `stop()` | `() => void` | Stops and finalizes the blob |
| `reset()` | `() => void` | Clears state and revokes the internal blob URL |

> **Blob-URL ownership:** `blobUrl` is owned by the hook and revoked on `reset()`. If you need the recording to outlive a reset, create your own URL from `recorder.blob` first.

### `<VideoTrimmer />`

```tsx
<VideoTrimmer
  source={blobUrl}                       // string URL of the video
  onStateChange={(state: TrimState) => …} // fires on every handle/mute change
  onLoad={({ duration, hasAudio }) => …}
  onError={(err: Error) => …}
  className="…"
  style={{ height: 420 }}                 // give it a height — it fills its container
/>
```

| Prop | Type | Notes |
|------|------|-------|
| `source` | `string` | Object URL or any video URL |
| `onStateChange` | `(state: TrimState) => void` | Current `{ start, end, mute, isFullDuration }` |
| `onLoad` | `({ duration, hasAudio }) => void` | Fired once metadata is known |
| `onError` | `(error: Error) => void` | Decode / load failures |
| `className`, `style` | — | The component is sized by its container |

### `createTrimmerExporter(source, state, onProgress?)`

Returns a `() => Promise<Blob>`. If `state` is `null` / full-duration, or WebCodecs is unavailable, it returns the **original** blob unchanged; otherwise it re-encodes just the selection.

```ts
const exporter = createTrimmerExporter(blobUrl, trimState, (p) =>
  console.log(`${Math.round(p * 100)}%`),
);
const trimmed = await exporter();
```

### `trimVideo(source, options)` — headless

```ts
import { trimVideo } from "react-record-trim";

const clip = await trimVideo(blobUrl, {
  start: 2.5,  // seconds
  end: 8.0,
  mute: false,
  onProgress: (p) => console.log(p),
});
```

### Utilities & types

Also exported: `formatDuration`, `formatTimecode`, `hasVideoEncoder`, and the types
`TrimState`, `TrimOptions`, `RecordingStatus`, `ScreenRecorderOptions`, `ScreenRecorderResult`, `MediaMetadata`, `VideoTrackInfo`, `AudioTrackInfo`.

## Browser support

| Feature | Chrome/Edge 94+ | Safari 16.4+ | Firefox |
|---------|:---:|:---:|:---:|
| Screen recording | ✅ | ✅ | ✅ |
| WebCodecs trimming | ✅ | ⚠️ partial | ❌ |

When WebCodecs is unavailable, trimming **degrades gracefully**: `trimVideo` / `createTrimmerExporter` return the original blob, and `<VideoTrimmer>` shows a "Preview only" badge with the handles hidden. Nothing throws.

> **Buffer polyfill:** WebM demuxing (via `ts-ebml`) expects a Node-style `Buffer` global. In a bundler like Vite, set it once at app startup:
> ```ts
> import { Buffer } from "buffer";
> globalThis.Buffer ??= Buffer;
> ```
> See [`demo/main.tsx`](./demo/main.tsx).

## Development

```bash
bun install        # or npm install

bun run dev        # Vite dev server for the demo app
bun run build      # Build the library -> dist/ (ESM + CJS + .d.ts)
bun run build:demo # Build the static demo -> demo-dist/
bun run typecheck  # tsc --noEmit
bun run lint       # Biome
```

The library is built with **Vite library mode** (`vite.lib.config.ts`) and emits `dist/index.js` (ESM), `dist/index.cjs` (CJS), and a rolled-up `dist/index.d.ts`.

## How it works

```
src/
  index.ts                  # Public exports
  types.ts                  # Shared interfaces
  hooks/
    use-screen-recorder.ts  # getDisplayMedia + MediaRecorder
  components/
    video-trimmer.tsx       # <VideoTrimmer> (self-styled)
    icons.tsx               # Inline SVG icons
  lib/
    encoder.ts              # trimVideo() — WebCodecs decode → re-encode
    utils.ts                # clamp / timecode / capability checks
    demuxer/
      media-demuxer.ts      # Auto-detects MP4 vs WebM
      mp4-demuxer.ts        # MP4 parsing (mp4box)
      webm-demuxer.ts       # WebM parsing (ts-ebml)
```

Runtime dependencies: `mp4-muxer`, `webm-muxer`, `mp4box`, `ts-ebml`, `buffer`.

## License

[MIT](./LICENSE) © Jeff Hodges
