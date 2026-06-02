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

export interface TrimOptions {
  start: number;
  end: number;
  mute?: boolean;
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
