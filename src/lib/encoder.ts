import * as mp4Muxer from "mp4-muxer";
import * as webmMuxer from "webm-muxer";
import type { AudioTrackInfo, TrimOptions, VideoTrackInfo } from "../types";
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
  video: VideoTrackInfo,
  audio: AudioTrackInfo | undefined,
): MuxerHandle {
  const muxer = new mp4Muxer.Muxer({
    target: new mp4Muxer.ArrayBufferTarget(),
    video: {
      codec: getMp4VideoCodec(video.codec),
      width: video.codedWidth,
      height: video.codedHeight,
    },
    audio: audio
      ? {
          codec: audio.codec === "opus" ? "opus" : "aac",
          sampleRate: audio.sampleRate,
          numberOfChannels: audio.numberOfChannels,
        }
      : undefined,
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
  video: VideoTrackInfo,
  audio: AudioTrackInfo | undefined,
): MuxerHandle {
  const muxer = new webmMuxer.Muxer({
    target: new webmMuxer.ArrayBufferTarget(),
    video: {
      codec: video.codec.startsWith("avc")
        ? "avc"
        : video.codec.startsWith("vp")
          ? "V_VP9"
          : (video.codec as "avc" | "V_VP9"),
      width: video.codedWidth,
      height: video.codedHeight,
    },
    audio: audio
      ? {
          codec: audio.codec === "opus" ? "opus" : "aac",
          sampleRate: audio.sampleRate,
          numberOfChannels: audio.numberOfChannels,
        }
      : undefined,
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

export async function trimVideo(
  sourceUrl: string,
  options: TrimOptions,
): Promise<Blob> {
  const { start, end, mute, onProgress } = options;

  onProgress?.(0);

  if (!hasVideoEncoder()) {
    const response = await fetch(sourceUrl);
    const blob = await response.blob();
    onProgress?.(1);
    return blob;
  }

  const demuxer = new MediaDemuxer();
  const metadata = await demuxer.init(sourceUrl);

  const { video, audio } = metadata;
  const audioForMuxer = audio && !mute ? audio : undefined;

  if (!video) {
    throw new Error("No video track found");
  }

  const isWebM = metadata.type === "webm";
  const muxer = isWebM
    ? createWebmMuxer(video, audioForMuxer)
    : createMp4Muxer(video, audioForMuxer);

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

  videoEncoder.configure({
    codec: video.codec.startsWith("avc") ? "avc1.420028" : video.codec,
    width: video.codedWidth,
    height: video.codedHeight,
    bitrate: 5_000_000,
    framerate: video.fps || 30,
  });

  const videoDecoder = new VideoDecoder({
    output: (frame) => {
      if (frame.timestamp >= start * 1e6 && frame.timestamp <= end * 1e6) {
        if (firstTimestamp < 0) firstTimestamp = frame.timestamp;
        videoEncoder.encode(frame);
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

  return new Blob([buffer], { type: isWebM ? "video/webm" : "video/mp4" });
}
