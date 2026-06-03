// Components

export type {
  VideoTrimmerHandle,
  VideoTrimmerProps,
} from "./components/video-trimmer";
export {
  createTrimmerExporter,
  VideoTrimmer,
} from "./components/video-trimmer";

// Hooks
export { useScreenRecorder } from "./hooks/use-screen-recorder";
// Codecs / export options
export {
  CODEC_CANDIDATES,
  detectSupportedCodecs,
  fitDimensions,
  getCodecCandidate,
  RESOLUTION_PRESETS,
} from "./lib/codecs";
// Encoder
export { trimVideo } from "./lib/encoder";

// Utilities
export { formatDuration, formatTimecode, hasVideoEncoder } from "./lib/utils";

// Types
export type {
  AudioTrackInfo,
  ExportCodec,
  ExportCodecId,
  ExportControls,
  MediaMetadata,
  RecordingStatus,
  ResolutionPreset,
  ScreenRecorderOptions,
  ScreenRecorderResult,
  TrimOptions,
  TrimState,
  VideoTrackInfo,
} from "./types";
