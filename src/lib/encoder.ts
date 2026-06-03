import * as mp4Muxer from "mp4-muxer";
import * as webmMuxer from "webm-muxer";
import type { TrimOptions, VideoTrackInfo } from "../types";
import {
  type CodecCandidate,
  fitDimensions,
  getCodecCandidate,
} from "./codecs";
import { MediaDemuxer } from "./demuxer/media-demuxer";
import { createDeferred, hasVideoEncoder } from "./utils";

interface MuxerHandle {
  addVideoChunk(
    chunk: EncodedVideoChunk,
    meta: EncodedVideoChunkMetadata | undefined,
    timestamp: number,
  ): void;
  finalize(): void;
  buffer: ArrayBuffer;
}

function getMp4VideoCodec(codec: string): "avc" | "hevc" | "vp9" | "av1" {
  if (codec.startsWith("avc")) return "avc";
  if (codec.startsWith("hvc") || codec.startsWith("hev")) return "hevc";
  if (codec.startsWith("vp")) return "vp9";
  if (codec.startsWith("av0")) return "av1";
  return "avc";
}

function createMp4Muxer(
  codec: "avc" | "hevc" | "vp9" | "av1",
  width: number,
  height: number,
): MuxerHandle {
  const muxer = new mp4Muxer.Muxer({
    target: new mp4Muxer.ArrayBufferTarget(),
    video: { codec, width, height },
    fastStart: "in-memory",
  });
  return {
    addVideoChunk: (chunk, meta, timestamp) =>
      muxer.addVideoChunk(chunk, meta, timestamp),
    finalize: () => muxer.finalize(),
    get buffer() {
      return muxer.target.buffer;
    },
  };
}

function createWebmMuxer(
  codec: "V_VP8" | "V_VP9" | "V_AV1",
  width: number,
  height: number,
): MuxerHandle {
  const muxer = new webmMuxer.Muxer({
    target: new webmMuxer.ArrayBufferTarget(),
    video: { codec, width, height },
  });
  return {
    addVideoChunk: (chunk, meta, timestamp) =>
      muxer.addVideoChunk(chunk, meta, timestamp),
    finalize: () => muxer.finalize(),
    get buffer() {
      return muxer.target.buffer;
    },
  };
}

/** Roughly 0.1 bits/pixel, clamped to a sane range. */
function computeBitrate(width: number, height: number, fps: number): number {
  const bpp = 0.1;
  return Math.min(
    40_000_000,
    Math.max(800_000, Math.round(width * height * fps * bpp)),
  );
}

interface OutputProfile {
  encoderCodec: string;
  mimeType: string;
  createMuxer: (width: number, height: number) => MuxerHandle;
  /**
   * For H.264/H.265 in MP4: request a length-prefixed bitstream so the encoder
   * emits a decoder description. Without it Chrome defaults to Annex-B and
   * mp4-muxer can't build the sample description (crashes on finalize).
   */
  bitstreamFormat?: "avc" | "hevc";
}

/** Resolve the encoder codec string + muxer for the chosen (or source) format. */
function resolveOutputProfile(
  video: VideoTrackInfo,
  sourceType: "mp4" | "webm",
  codecId: TrimOptions["codec"],
): OutputProfile {
  if (codecId) {
    const c = getCodecCandidate(codecId);
    if (!c) throw new Error(`Unknown export codec: ${codecId}`);
    return outputProfileFromCandidate(c);
  }

  // No explicit codec: re-encode in the source codec + container.
  if (sourceType === "webm") {
    const webmCodec = video.codec.startsWith("vp")
      ? "V_VP9"
      : (video.codec as "V_VP8" | "V_VP9" | "V_AV1");
    return {
      encoderCodec: video.codec,
      mimeType: "video/webm",
      createMuxer: (w, h) => createWebmMuxer(webmCodec, w, h),
    };
  }
  const mp4Codec = getMp4VideoCodec(video.codec);
  return {
    encoderCodec: video.codec.startsWith("avc") ? "avc1.420028" : video.codec,
    mimeType: "video/mp4",
    createMuxer: (w, h) => createMp4Muxer(mp4Codec, w, h),
    bitstreamFormat: bitstreamFormatFor(mp4Codec),
  };
}

function bitstreamFormatFor(
  mp4Codec: "avc" | "hevc" | "vp9" | "av1",
): "avc" | "hevc" | undefined {
  if (mp4Codec === "avc") return "avc";
  if (mp4Codec === "hevc") return "hevc";
  return undefined;
}

function outputProfileFromCandidate(c: CodecCandidate): OutputProfile {
  if (c.container === "mp4") {
    const mp4Codec = c.mp4Codec ?? "avc";
    return {
      encoderCodec: c.encoderCodec,
      mimeType: c.mimeType,
      createMuxer: (w, h) => createMp4Muxer(mp4Codec, w, h),
      bitstreamFormat: bitstreamFormatFor(mp4Codec),
    };
  }
  const webmCodec = c.webmCodec ?? "V_VP9";
  return {
    encoderCodec: c.encoderCodec,
    mimeType: c.mimeType,
    createMuxer: (w, h) => createWebmMuxer(webmCodec, w, h),
  };
}

/**
 * Trim (and optionally transcode / downscale) a video via WebCodecs.
 *
 * Decodes the source, keeps frames within `[start, end]`, optionally resizes
 * them to fit `maxWidth`/`maxHeight` (aspect ratio preserved, downscale-only),
 * and re-encodes into the chosen `codec` (or the source codec when omitted).
 *
 * Falls back to returning the original blob unchanged when WebCodecs is
 * unavailable. Note: audio is not currently carried into the output.
 */
export async function trimVideo(
  sourceUrl: string,
  options: TrimOptions,
): Promise<Blob> {
  const { start, end, codec, maxWidth, maxHeight, onProgress } = options;

  onProgress?.(0);

  if (!hasVideoEncoder()) {
    const response = await fetch(sourceUrl);
    const blob = await response.blob();
    onProgress?.(1);
    return blob;
  }

  const demuxer = new MediaDemuxer();
  const metadata = await demuxer.init(sourceUrl);

  const { video } = metadata;
  if (!video) {
    throw new Error("No video track found");
  }

  const target = fitDimensions(
    video.codedWidth,
    video.codedHeight,
    maxWidth ?? null,
    maxHeight ?? null,
  );
  const needsResize =
    target.width !== video.codedWidth || target.height !== video.codedHeight;

  const profile = resolveOutputProfile(video, metadata.type, codec);
  const fps = video.fps || 30;
  const bitrate = computeBitrate(target.width, target.height, fps);

  const encoderConfig: VideoEncoderConfig = {
    codec: profile.encoderCodec,
    width: target.width,
    height: target.height,
    bitrate,
    framerate: fps,
  };
  if (profile.bitstreamFormat === "avc") {
    encoderConfig.avc = { format: "avc" };
  } else if (profile.bitstreamFormat === "hevc") {
    (encoderConfig as VideoEncoderConfig & { hevc?: { format: "hevc" } }).hevc =
      { format: "hevc" };
  }
  const support = await VideoEncoder.isConfigSupported(encoderConfig);
  if (!support.supported) {
    throw new Error(
      `This browser can't encode ${profile.encoderCodec} at ${target.width}×${target.height}.`,
    );
  }

  const muxer = profile.createMuxer(target.width, target.height);

  let firstTimestamp = -1;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      const timestamp =
        chunk.timestamp - (firstTimestamp >= 0 ? firstTimestamp : 0);
      muxer.addVideoChunk(chunk, meta ?? undefined, timestamp);
      onProgress?.(Math.min(chunk.timestamp / (end * 1e6), 0.99));
    },
    error: (e) => console.error("VideoEncoder error:", e),
  });
  videoEncoder.configure(encoderConfig);

  // Resize pipeline: draw each decoded frame onto a target-sized canvas and
  // hand the encoder a fresh VideoFrame. Only used when downscaling.
  const canvas = needsResize
    ? new OffscreenCanvas(target.width, target.height)
    : null;
  const ctx = canvas?.getContext("2d") ?? null;

  const videoDecoder = new VideoDecoder({
    output: (frame) => {
      if (frame.timestamp >= start * 1e6 && frame.timestamp <= end * 1e6) {
        if (firstTimestamp < 0) firstTimestamp = frame.timestamp;
        if (needsResize && ctx && canvas) {
          ctx.drawImage(frame, 0, 0, target.width, target.height);
          const resized = new VideoFrame(canvas, {
            timestamp: frame.timestamp,
            duration: frame.duration ?? undefined,
          });
          videoEncoder.encode(resized);
          resized.close();
        } else {
          videoEncoder.encode(frame);
        }
      }
      frame.close();
    },
    error: (e) => console.error("VideoDecoder error:", e),
  });

  videoDecoder.configure({
    codec: video.codec,
    codedWidth: video.codedWidth,
    codedHeight: video.codedHeight,
    description: video.description,
  });

  const videoDeferred = createDeferred<void>();
  demuxer.setExtractionOptions(
    video,
    (chunk) => {
      if (videoDecoder.state === "configured") {
        videoDecoder.decode(
          new EncodedVideoChunk({
            type: chunk.type,
            timestamp: chunk.timestamp,
            duration: chunk.duration,
            data: chunk.data,
          }),
        );
      }
    },
    videoDeferred.resolve,
  );

  await demuxer.start(start, end);
  await videoDeferred.promise;

  await videoDecoder.flush();
  await videoEncoder.flush();

  muxer.finalize();

  const { buffer } = muxer;
  onProgress?.(1);

  return new Blob([buffer], { type: profile.mimeType });
}
