import type { ExportCodec, ExportCodecId, ResolutionPreset } from "../types";

/**
 * Internal codec descriptor: the WebCodecs encoder string plus the
 * container/muxer wiring needed to package the output.
 *
 * Codec strings use high profile/level tiers so a single configuration covers
 * everything up to 4K — the level field is a *maximum*, so smaller outputs are
 * still valid. `detectSupportedCodecs` probes these exact strings, so what the
 * menu offers always matches what the encoder can configure.
 */
export interface CodecCandidate {
  id: ExportCodecId;
  label: string;
  container: "mp4" | "webm";
  mimeType: string;
  extension: "mp4" | "webm";
  /** Codec string for `VideoEncoder.configure`. */
  encoderCodec: string;
  /** mp4-muxer video codec (when container === "mp4"). */
  mp4Codec?: "avc" | "hevc" | "av1" | "vp9";
  /** webm-muxer video codec (when container === "webm"). */
  webmCodec?: "V_VP8" | "V_VP9" | "V_AV1";
}

export const CODEC_CANDIDATES: readonly CodecCandidate[] = [
  {
    id: "h264",
    label: "H.264 (AVC)",
    container: "mp4",
    mimeType: "video/mp4",
    extension: "mp4",
    encoderCodec: "avc1.640034", // High @ 5.2 — covers up to 4K
    mp4Codec: "avc",
  },
  {
    id: "h265",
    label: "H.265 (HEVC)",
    container: "mp4",
    mimeType: "video/mp4",
    extension: "mp4",
    encoderCodec: "hvc1.1.6.L153.B0", // Main @ 5.1
    mp4Codec: "hevc",
  },
  {
    id: "av1",
    label: "AV1",
    container: "mp4",
    mimeType: "video/mp4",
    extension: "mp4",
    encoderCodec: "av01.0.13M.08", // Main @ 5.1, 8-bit
    mp4Codec: "av1",
  },
  {
    id: "vp9",
    label: "VP9",
    container: "webm",
    mimeType: "video/webm",
    extension: "webm",
    encoderCodec: "vp09.00.51.08", // Profile 0 @ 5.1, 8-bit
    webmCodec: "V_VP9",
  },
];

export function getCodecCandidate(
  id: ExportCodecId,
): CodecCandidate | undefined {
  return CODEC_CANDIDATES.find((c) => c.id === id);
}

function toExportCodec(c: CodecCandidate): ExportCodec {
  return {
    id: c.id,
    label: c.label,
    container: c.container,
    mimeType: c.mimeType,
    extension: c.extension,
  };
}

/**
 * Probe which codecs this browser can natively encode via WebCodecs.
 * Returns the supported subset of {@link CODEC_CANDIDATES} in preference order
 * (H.264 → H.265 → AV1 → VP9). Returns `[]` when WebCodecs is unavailable.
 */
export async function detectSupportedCodecs(probe?: {
  width?: number;
  height?: number;
  bitrate?: number;
  framerate?: number;
}): Promise<ExportCodec[]> {
  if (typeof VideoEncoder === "undefined") return [];
  const width = probe?.width ?? 1280;
  const height = probe?.height ?? 720;
  const bitrate = probe?.bitrate ?? 5_000_000;
  const framerate = probe?.framerate ?? 30;

  const checks = await Promise.all(
    CODEC_CANDIDATES.map(async (c) => {
      try {
        const { supported } = await VideoEncoder.isConfigSupported({
          codec: c.encoderCodec,
          width,
          height,
          bitrate,
          framerate,
        });
        return supported ? c : null;
      } catch {
        return null;
      }
    }),
  );

  return checks
    .filter((c): c is CodecCandidate => c !== null)
    .map(toExportCodec);
}

/** Built-in downscale presets (a bounding box each; aspect ratio is preserved). */
export const RESOLUTION_PRESETS: readonly ResolutionPreset[] = [
  { id: "original", label: "Original", maxWidth: null, maxHeight: null },
  { id: "2160p", label: "4K · 2160p", maxWidth: 3840, maxHeight: 2160 },
  { id: "1440p", label: "QHD · 1440p", maxWidth: 2560, maxHeight: 1440 },
  { id: "1080p", label: "Full HD · 1080p", maxWidth: 1920, maxHeight: 1080 },
  { id: "720p", label: "HD · 720p", maxWidth: 1280, maxHeight: 720 },
  { id: "480p", label: "SD · 480p", maxWidth: 854, maxHeight: 480 },
];

/**
 * Fit `srcWidth`×`srcHeight` inside the `maxWidth`/`maxHeight` bounding box
 * while preserving aspect ratio. Only ever scales *down* (scale is clamped to
 * 1), and rounds to even dimensions (required by most video codecs).
 */
export function fitDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number | null,
  maxHeight: number | null,
): { width: number; height: number } {
  const scale = Math.min(
    1,
    maxWidth ? maxWidth / srcWidth : 1,
    maxHeight ? maxHeight / srcHeight : 1,
  );
  const even = (n: number) => Math.max(2, Math.round(n) - (Math.round(n) % 2));
  return { width: even(srcWidth * scale), height: even(srcHeight * scale) };
}
