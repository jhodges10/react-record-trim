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

// Encoder
export { trimVideo } from "./lib/encoder";

// Utilities
export { formatDuration, formatTimecode, hasVideoEncoder } from "./lib/utils";

// Types
export type {
  AudioTrackInfo,
  MediaMetadata,
  RecordingStatus,
  ScreenRecorderOptions,
  ScreenRecorderResult,
  TrimOptions,
  TrimState,
  VideoTrackInfo,
} from "./types";
