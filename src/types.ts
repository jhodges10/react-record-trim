export interface VideoTrackInfo {
  id: number;
  type: "video";
  codec: string;
  duration?: number;
  fps: number;
  codedWidth: number;
  codedHeight: number;
  description?: Uint8Array;
  track: unknown;
}

export interface AudioTrackInfo {
  id: number;
  type: "audio";
  codec: string;
  duration?: number;
  sampleRate: number;
  numberOfChannels: number;
  track: unknown;
}

export interface MediaMetadata {
  type: "mp4" | "webm";
  duration: number;
  video?: VideoTrackInfo;
  audio?: AudioTrackInfo;
}

export interface DemuxedSample {
  data: Uint8Array | ArrayBuffer;
  type: "key" | "delta";
  timestamp: number;
  duration: number;
  mediaType?: string;
}

export interface Demuxer {
  init(url: string, options?: { signal?: AbortSignal }): Promise<MediaMetadata>;
  setExtractionOptions(
    track: VideoTrackInfo | AudioTrackInfo,
    onSample: (sample: DemuxedSample) => void,
    onDone: () => void,
  ): void;
  start(startTime?: number, endTime?: number): Promise<void>;
  stop(): void;
}

/** Identifier for a target export codec. */
export type ExportCodecId = "h264" | "h265" | "av1" | "vp9";

/** A codec the current browser can natively encode (from `detectSupportedCodecs`). */
export interface ExportCodec {
  /** Stable identifier passed to `trimVideo`/`createTrimmerExporter`. */
  id: ExportCodecId;
  /** Human-readable name, e.g. "H.264 (AVC)". */
  label: string;
  /** Container the encoded video is muxed into. */
  container: "mp4" | "webm";
  /** MIME type of the produced blob, e.g. "video/mp4". */
  mimeType: string;
  /** File extension to use for downloads, e.g. "mp4". */
  extension: "mp4" | "webm";
}

/** A downscale preset (a bounding box; aspect ratio is always preserved, never upscaled). */
export interface ResolutionPreset {
  id: string;
  label: string;
  /** Max width in pixels, or null for "original". */
  maxWidth: number | null;
  /** Max height in pixels, or null for "original". */
  maxHeight: number | null;
}

export interface TrimOptions {
  start: number;
  end: number;
  mute?: boolean;
  /**
   * Target codec to transcode into. When omitted, the source codec/container
   * are preserved (WebM in → WebM out).
   */
  codec?: ExportCodecId;
  /** Downscale bounding box (width). Aspect ratio preserved; never upscaled. */
  maxWidth?: number;
  /** Downscale bounding box (height). Aspect ratio preserved; never upscaled. */
  maxHeight?: number;
  onProgress?: (progress: number) => void;
}

/** Options for {@link createTrimmerExporter} beyond the trim range itself. */
export interface ExportControls {
  codec?: ExportCodecId;
  maxWidth?: number;
  maxHeight?: number;
  onProgress?: (progress: number) => void;
}

export interface TrimState {
  start: number;
  end: number;
  mute: boolean;
  isFullDuration: boolean;
}

export type RecordingStatus =
  | "idle"
  | "requesting"
  | "recording"
  | "stopping"
  | "stopped";

export interface ScreenRecorderOptions {
  mimeType?: string;
  videoBitsPerSecond?: number;
  preferCurrentTab?: boolean;
}

export interface ScreenRecorderResult {
  status: RecordingStatus;
  elapsedSeconds: number;
  blob: Blob | null;
  blobUrl: string | null;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  reset: () => void;
}
