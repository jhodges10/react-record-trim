import * as tsEbml from "ts-ebml";
import type {
  AudioTrackInfo,
  DemuxedSample,
  Demuxer,
  MediaMetadata,
  VideoTrackInfo,
} from "../../types";

interface EBMLElement {
  name: string;
  type: string;
  value: number | string | Uint8Array;
  data?: Uint8Array;
}

interface TrackParsed {
  id?: number;
  trackType?: number;
  codecId?: string;
  width?: number;
  height?: number;
  sampleRate?: number;
  channels?: number;
  defaultDuration?: number;
  codecPrivate?: Uint8Array;
}

interface Extractor {
  track: VideoTrackInfo | AudioTrackInfo;
  onSample: (sample: DemuxedSample) => void;
  onDone?: () => void;
  isDone: boolean;
}

export class WebMDemuxer implements Demuxer {
  #abortController = new AbortController();
  #metadata!: MediaMetadata;
  #elements!: EBMLElement[];
  #extractors: Record<number, Extractor> = {};

  async init(
    url: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<MediaMetadata> {
    options.signal?.addEventListener(
      "abort",
      () => this.#abortController.abort(),
      { once: true },
    );

    const response = await fetch(url, {
      signal: this.#abortController.signal,
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch "${url}"`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const result = this.#parseMetadata(arrayBuffer);
    this.#metadata = result.metadata;
    this.#elements = result.elements;

    return this.#metadata;
  }

  #parseMetadata(arrayBuffer: ArrayBuffer): {
    metadata: MediaMetadata;
    elements: EBMLElement[];
    timestampScale: number;
  } {
    const decoder = new tsEbml.Decoder();
    const elements = decoder.decode(arrayBuffer) as unknown as EBMLElement[];

    let timestampScale = 1000000;
    let duration = 0;
    const tracks: Record<number, TrackParsed> = {};
    let currentTrack: TrackParsed | null = null;

    for (const el of elements) {
      const name = el.name;
      const value = el.value;

      switch (name) {
        case "TimecodeScale":
        case "TimestampScale":
          timestampScale = value as number;
          break;
        case "Duration":
          duration = ((value as number) * timestampScale) / 1e9;
          break;
        case "TrackNumber":
          if (!currentTrack) currentTrack = {};
          currentTrack.id = value as number;
          break;
        case "TrackType":
          if (!currentTrack) currentTrack = {};
          currentTrack.trackType = value as number;
          break;
        case "CodecID":
          if (!currentTrack) currentTrack = {};
          currentTrack.codecId =
            typeof value === "string" ? value.replace("\0", "") : String(value);
          break;
        case "PixelWidth":
          if (!currentTrack) currentTrack = {};
          currentTrack.width = value as number;
          break;
        case "PixelHeight":
          if (!currentTrack) currentTrack = {};
          currentTrack.height = value as number;
          break;
        case "SamplingFrequency":
          if (!currentTrack) currentTrack = {};
          currentTrack.sampleRate = value as number;
          break;
        case "Channels":
          if (!currentTrack) currentTrack = {};
          currentTrack.channels = value as number;
          break;
        case "DefaultDuration":
          if (!currentTrack) currentTrack = {};
          currentTrack.defaultDuration = value as number;
          break;
        case "CodecPrivate":
          if (!currentTrack) currentTrack = {};
          currentTrack.codecPrivate = value as Uint8Array;
          break;
      }

      if (currentTrack?.id && currentTrack.trackType && currentTrack.codecId) {
        if (!tracks[currentTrack.id]) {
          tracks[currentTrack.id] = { ...currentTrack };
        } else {
          Object.assign(tracks[currentTrack.id], currentTrack);
        }
      }
    }

    let video: VideoTrackInfo | undefined;
    let audio: AudioTrackInfo | undefined;

    for (const track of Object.values(tracks)) {
      if (track.trackType === 1 && track.id && track.width && track.height) {
        const codec = getWebCodecsVideoCodec(track.codecId);
        if (!codec) continue;
        video = {
          id: track.id,
          type: "video",
          codec,
          codedWidth: track.width,
          codedHeight: track.height,
          fps: track.defaultDuration ? 1e9 / track.defaultDuration : 30,
          description: track.codecPrivate,
          track,
        };
      } else if (
        track.trackType === 2 &&
        track.id &&
        track.sampleRate &&
        track.channels
      ) {
        const codec = getWebCodecsAudioCodec(track.codecId);
        if (!codec) continue;
        audio = {
          id: track.id,
          type: "audio",
          codec,
          sampleRate: track.sampleRate,
          numberOfChannels: track.channels,
          track,
        };
      }
    }

    return {
      metadata: { type: "webm", duration, video, audio },
      elements,
      timestampScale,
    };
  }

  setExtractionOptions(
    track: VideoTrackInfo | AudioTrackInfo,
    onSample: (sample: DemuxedSample) => void,
    onDone: () => void,
  ): void {
    this.#extractors[track.id] = { track, onSample, onDone, isDone: false };
  }

  #parseSimpleBlock(data: Uint8Array): {
    trackNumber: number;
    timecode: number;
    keyframe: boolean;
    frameData: Uint8Array;
  } | null {
    if (!data || data.byteLength < 4) return null;

    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 0;

    const firstByte = view.getUint8(offset);
    let trackNumber: number;
    let trackNumLength: number;

    if (firstByte & 0x80) {
      trackNumber = firstByte & 0x7f;
      trackNumLength = 1;
    } else if (firstByte & 0x40) {
      trackNumber = ((firstByte & 0x3f) << 8) | view.getUint8(offset + 1);
      trackNumLength = 2;
    } else {
      trackNumber = 1;
      trackNumLength = 1;
    }
    offset += trackNumLength;

    const timecode = view.getInt16(offset, false);
    offset += 2;

    const flags = view.getUint8(offset);
    offset += 1;

    const keyframe = (flags & 0x80) !== 0;
    const frameData = new Uint8Array(
      data.buffer,
      data.byteOffset + offset,
      data.byteLength - offset,
    );

    return { trackNumber, timecode, keyframe, frameData };
  }

  async start(_startTime = 0, endTime?: number): Promise<void> {
    let clusterTimestamp = 0;
    const startUs = _startTime * 1e6;
    const endUs = endTime ? endTime * 1e6 : Number.POSITIVE_INFINITY;

    for (const el of this.#elements) {
      if (el.name === "Timestamp" || el.name === "Timecode") {
        clusterTimestamp = el.value as number;
      }

      if (el.name === "SimpleBlock" && el.data) {
        const parsed = this.#parseSimpleBlock(el.data);
        if (!parsed) continue;

        const { trackNumber, timecode, keyframe, frameData } = parsed;
        const extractor = this.#extractors[trackNumber];

        if (extractor && frameData.byteLength > 0) {
          const timestampMs = clusterTimestamp + timecode;
          const timestampUs = timestampMs * 1000;

          if (timestampUs >= startUs && timestampUs <= endUs) {
            extractor.onSample({
              type: keyframe ? "key" : "delta",
              timestamp: timestampUs,
              duration: 33333,
              data: frameData,
            });
          }
        }
      }
    }

    for (const extractor of Object.values(this.#extractors)) {
      extractor.onDone?.();
    }
  }

  stop(): void {
    this.#abortController.abort("stopped");
  }
}

function getWebCodecsVideoCodec(codecId?: string): string | null {
  if (codecId?.startsWith("V_VP9")) return "vp09.00.10.08";
  if (codecId?.startsWith("V_VP8")) return "vp8";
  if (codecId?.startsWith("V_AV1")) return "av01.0.01M.08";
  if (codecId?.startsWith("V_MPEG4/ISO/AVC")) return "avc1.42001E";
  return null;
}

function getWebCodecsAudioCodec(codecId?: string): string | null {
  if (codecId?.startsWith("A_OPUS")) return "opus";
  if (codecId?.startsWith("A_VORBIS")) return "vorbis";
  return null;
}
