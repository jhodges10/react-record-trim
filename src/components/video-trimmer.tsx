import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { trimVideo } from "../lib/encoder";
import {
  clamp,
  formatDuration,
  formatTimecode,
  hasVideoEncoder,
} from "../lib/utils";
import type { ExportControls, TrimState } from "../types";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "./icons";

export interface VideoTrimmerProps {
  source: string;
  className?: string;
  style?: CSSProperties;
  onStateChange?: (state: TrimState) => void;
  onLoad?: (info: {
    duration: number;
    hasAudio: boolean;
    width: number;
    height: number;
  }) => void;
  onError?: (error: Error) => void;
}

export interface VideoTrimmerHandle {
  toBlob: () => Promise<Blob>;
  state: TrimState | null;
}

const HANDLE_WIDTH = 20;

type DragTarget = "left" | "right" | "seek" | null;

export function VideoTrimmer({
  source,
  className,
  style,
  onStateChange,
  onLoad,
  onError,
}: VideoTrimmerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const animationFrameRef = useRef<number | null>(null);

  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [canTrim] = useState(hasVideoEncoder);
  const [isDragging, setIsDragging] = useState<DragTarget>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Refs for values needed in callbacks without re-renders
  const trimStartRef = useRef(trimStart);
  const trimEndRef = useRef(trimEnd);
  const durationRef = useRef(duration);
  const isDraggingRef = useRef(isDragging);
  const isPlayingRef = useRef(isPlaying);

  trimStartRef.current = trimStart;
  trimEndRef.current = trimEnd;
  durationRef.current = duration;
  isDraggingRef.current = isDragging;
  isPlayingRef.current = isPlaying;

  // Hold callback props in refs so effects can depend only on real data
  // (e.g. `source`) and never re-run just because a parent passed a fresh
  // inline `onLoad`/`onError`/`onStateChange` closure on every render.
  const onLoadRef = useRef(onLoad);
  const onErrorRef = useRef(onError);
  const onStateChangeRef = useRef(onStateChange);
  onLoadRef.current = onLoad;
  onErrorRef.current = onError;
  onStateChangeRef.current = onStateChange;

  // Initialize video when source changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;

    setErrorMsg(null);
    setIsLoaded(false);

    video.src = source;
    video.load();

    const finalizeDuration = (dur: number) => {
      setDuration(dur);
      setTrimStart(0);
      setTrimEnd(dur);
      setHasAudio(true);
      setIsLoaded(true);
      video.currentTime = 0;
      setCurrentTime(0);
      onLoadRef.current?.({
        duration: dur,
        hasAudio: true,
        width: video.videoWidth,
        height: video.videoHeight,
      });
    };

    const handleLoadedMetadata = () => {
      const dur = video.duration;
      if (Number.isFinite(dur) && dur > 0) {
        finalizeDuration(dur);
        return;
      }
      // MediaRecorder-produced WebM blobs (screen recordings, canvas captures)
      // ship without a duration in the header, so `video.duration` comes back
      // as Infinity or ~0. Seeking past the end forces the media engine to
      // scan the file and emit `durationchange` with the real value.
      const handleDurationChange = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          video.removeEventListener("durationchange", handleDurationChange);
          finalizeDuration(video.duration);
        }
      };
      video.addEventListener("durationchange", handleDurationChange);
      video.currentTime = 1e101;
    };

    const handleTimeUpdate = () => {
      // Don't enforce trim bounds until the real duration is known — otherwise
      // the duration-resolution seek above is yanked back to 0 mid-scan.
      if (durationRef.current <= 0) return;
      if (video.currentTime >= trimEndRef.current) {
        video.pause();
        video.currentTime = trimEndRef.current;
        setCurrentTime(trimEndRef.current);
        setIsPlaying(false);
      }
    };

    const animatePlayhead = () => {
      if (isPlayingRef.current && video && !video.paused) {
        setCurrentTime(video.currentTime);
        animationFrameRef.current = requestAnimationFrame(animatePlayhead);
      }
    };

    const handlePlay = () => {
      setIsPlaying(true);
      animationFrameRef.current = requestAnimationFrame(animatePlayhead);
    };

    const handlePause = () => {
      setIsPlaying(false);
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      setCurrentTime(video.currentTime);
    };

    const handleError = () => {
      const msg = video.error?.message || "Failed to load video";
      setErrorMsg(msg);
      onErrorRef.current?.(video.error ? new Error(msg) : new Error(msg));
    };

    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePause);
    video.addEventListener("error", handleError);

    return () => {
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("pause", handlePause);
      video.removeEventListener("error", handleError);
    };
  }, [source]);

  // Sync state changes outward
  useEffect(() => {
    if (!isLoaded || !duration) return;
    onStateChangeRef.current?.({
      start: trimStart,
      end: trimEnd,
      mute: isMuted,
      isFullDuration: Math.abs(trimEnd - trimStart - duration) < 0.1,
    });
  }, [trimStart, trimEnd, isMuted, isLoaded, duration]);

  // Keep playhead within trim bounds
  useEffect(() => {
    if (!isLoaded || isDragging === "left" || isDragging === "right") return;
    const video = videoRef.current;
    if (!video) return;

    if (currentTime < trimStart) {
      video.currentTime = trimStart;
      setCurrentTime(trimStart);
    } else if (currentTime > trimEnd) {
      video.currentTime = trimEnd;
      setCurrentTime(trimEnd);
    }
  }, [trimStart, trimEnd, isLoaded, isDragging, currentTime]);

  // Cleanup animation frame
  useEffect(() => {
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, []);

  const seekTo = useCallback((time: number, constrainToTrim = true) => {
    const video = videoRef.current;
    if (!video) return;
    const minTime = constrainToTrim ? trimStartRef.current : 0;
    const maxTime = constrainToTrim ? trimEndRef.current : durationRef.current;
    const clampedTime = clamp(time, minTime, maxTime);
    video.currentTime = clampedTime;
    setCurrentTime(clampedTime);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (isPlaying) {
      video.pause();
    } else {
      if (
        video.currentTime < trimStartRef.current ||
        video.currentTime >= trimEndRef.current ||
        video.ended
      ) {
        video.currentTime = trimStartRef.current;
        setCurrentTime(trimStartRef.current);
      }
      video.play().catch(() => {});
    }
  }, [isPlaying]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  }, []);

  // Spacebar to toggle play/pause
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT"
      )
        return;
      if (e.code === "Space" && isLoaded) {
        e.preventDefault();
        togglePlay();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isLoaded, togglePlay]);

  const handleTimelinePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const timeline = timelineRef.current;
      if (!timeline || !durationRef.current) return;

      const rect = timeline.getBoundingClientRect();
      const x = e.clientX - rect.left - 16;
      const width = rect.width - 32;
      const time = (x / width) * durationRef.current;

      const handleClickWidth = 30;
      const startX = (trimStartRef.current / durationRef.current) * width;
      const endX = (trimEndRef.current / durationRef.current) * width;

      if (Math.abs(x - startX) < handleClickWidth && canTrim) {
        setIsDragging("left");
      } else if (Math.abs(x - endX) < handleClickWidth && canTrim) {
        setIsDragging("right");
      } else {
        setIsDragging("seek");
        seekTo(time, true);
      }

      timeline.setPointerCapture(e.pointerId);
    },
    [canTrim, seekTo],
  );

  const handleTimelinePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      const timeline = timelineRef.current;
      if (!timeline) return;

      const rect = timeline.getBoundingClientRect();
      const x = clamp(e.clientX - rect.left - 16, 0, rect.width - 32);
      const width = rect.width - 32;
      const time = (x / width) * durationRef.current;

      if (isDraggingRef.current === "left") {
        const newStart = clamp(time, 0, trimEndRef.current - 0.5);
        setTrimStart(newStart);
        seekTo(newStart, false);
      } else if (isDraggingRef.current === "right") {
        const newEnd = clamp(
          time,
          trimStartRef.current + 0.5,
          durationRef.current,
        );
        setTrimEnd(newEnd);
        seekTo(newEnd, false);
      } else {
        seekTo(time, true);
      }
    },
    [seekTo],
  );

  const handleTimelinePointerUp = useCallback(() => {
    setIsDragging(null);
  }, []);

  // Calculate positions
  const startPercent = duration ? (trimStart / duration) * 100 : 0;
  const endPercent = duration ? (trimEnd / duration) * 100 : 100;
  const trimDuration = trimEnd - trimStart;
  const playheadProgress =
    trimDuration > 0
      ? clamp((currentTime - trimStart) / trimDuration, 0, 1)
      : 0;

  const playheadStyle: CSSProperties =
    canTrim && duration
      ? {
          left: `calc(16px + (100% - 32px) * ${startPercent / 100} + ${HANDLE_WIDTH}px + ${playheadProgress} * ((100% - 32px) * ${(endPercent - startPercent) / 100} - ${HANDLE_WIDTH * 2}px))`,
        }
      : {
          left: `calc(16px + (100% - 32px) * ${duration ? currentTime / duration : 0})`,
        };

  return (
    <div className={`vt ${className ?? ""}`} style={style}>
      <style>{STYLES}</style>

      {/* Video viewport */}
      <div className="vt-viewport">
        <video
          ref={videoRef}
          className="vt-video"
          playsInline
          preload="auto"
          controls={false}
        />
        {errorMsg && <div className="vt-error">{errorMsg}</div>}
      </div>

      {/* Controls bar */}
      <div className="vt-controls">
        <div className="vt-controls-left">
          <button
            type="button"
            className="vt-btn"
            onClick={togglePlay}
            disabled={!isLoaded}
          >
            {isPlaying ? <PauseIcon /> : <PlayIcon />}
          </button>
        </div>

        <div className="vt-controls-center">
          <span className="vt-time">{formatTimecode(currentTime)}</span>
        </div>

        <div className="vt-controls-right">
          <span className="vt-duration">
            {formatDuration(trimEnd - trimStart)}
          </span>
          {hasAudio && canTrim && (
            <button type="button" className="vt-btn" onClick={toggleMute}>
              {isMuted ? <VolumeOffIcon /> : <VolumeOnIcon />}
            </button>
          )}
          {!canTrim && <span className="vt-warning">Preview only</span>}
        </div>
      </div>

      {/* Timeline */}
      <div
        ref={timelineRef}
        className="vt-timeline"
        onPointerDown={handleTimelinePointerDown}
        onPointerMove={handleTimelinePointerMove}
        onPointerUp={handleTimelinePointerUp}
        onLostPointerCapture={handleTimelinePointerUp}
      >
        <div className="vt-track" />

        {canTrim && (
          <div
            className="vt-selection"
            style={{
              left: `calc(16px + (100% - 32px) * ${startPercent / 100})`,
              width: `calc((100% - 32px) * ${(endPercent - startPercent) / 100})`,
            }}
          >
            <div className="vt-handle vt-handle-left">
              <ChevronLeftIcon />
            </div>
            <div className="vt-handle vt-handle-right">
              <ChevronRightIcon />
            </div>
          </div>
        )}

        <div className="vt-playhead" style={playheadStyle} />
      </div>
    </div>
  );
}

// Imperative API for exporting trimmed video.
//
// The third argument accepts either a plain progress callback (legacy form) or
// an ExportControls object to also pick a target codec and/or downscale. When
// no conversion is requested and the selection spans the full duration, the
// original blob is returned untouched.
export function createTrimmerExporter(
  source: string,
  state: TrimState | null,
  controls?: ExportControls | ((progress: number) => void),
): () => Promise<Blob> {
  const opts: ExportControls =
    typeof controls === "function"
      ? { onProgress: controls }
      : (controls ?? {});
  const wantsConversion =
    opts.codec != null || opts.maxWidth != null || opts.maxHeight != null;

  return async () => {
    if (!source) throw new Error("No source to export");

    const passthrough =
      !hasVideoEncoder() ||
      ((!state || state.isFullDuration) && !wantsConversion);
    if (passthrough) {
      const response = await fetch(source);
      return response.blob();
    }

    return trimVideo(source, {
      start: state?.start ?? 0,
      end: state?.end ?? Number.POSITIVE_INFINITY,
      mute: state?.mute ?? false,
      codec: opts.codec,
      maxWidth: opts.maxWidth,
      maxHeight: opts.maxHeight,
      onProgress: opts.onProgress,
    });
  };
}

const STYLES = `
  .vt {
    display: flex;
    flex-direction: column;
    background: #0d0f14;
    border-radius: 8px;
    overflow: hidden;
    font-family: system-ui, -apple-system, sans-serif;
    height: 100%;
    min-height: 0;
  }

  .vt-viewport {
    position: relative;
    background: #000;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .vt-video {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
  }

  .vt-error {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0,0,0,0.8);
    color: #ef4444;
    font-size: 14px;
    padding: 20px;
    text-align: center;
  }

  .vt-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    background: #13151c;
    border-top: 1px solid #252830;
    flex-shrink: 0;
  }

  .vt-controls-left,
  .vt-controls-right {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 120px;
  }

  .vt-controls-right {
    justify-content: flex-end;
  }

  .vt-controls-center {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .vt-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border: none;
    border-radius: 8px;
    background: #1e2028;
    color: #c4c7d4;
    cursor: pointer;
    transition: all 0.15s;
  }

  .vt-btn:hover:not(:disabled) {
    background: #282b36;
    color: #fff;
  }

  .vt-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .vt-time {
    font-size: 18px;
    font-weight: 600;
    color: #fff;
    font-variant-numeric: tabular-nums;
    font-family: 'SF Mono', 'Monaco', 'Menlo', monospace;
    letter-spacing: 0.02em;
  }

  .vt-duration {
    font-size: 12px;
    color: #8b8fa3;
  }

  .vt-warning {
    font-size: 11px;
    color: #f59e0b;
    background: rgba(245, 158, 11, 0.1);
    padding: 4px 8px;
    border-radius: 4px;
  }

  .vt-timeline {
    position: relative;
    height: 48px;
    background: #0d0f14;
    cursor: pointer;
    user-select: none;
    touch-action: none;
    flex-shrink: 0;
  }

  .vt-track {
    position: absolute;
    top: 50%;
    left: 16px;
    right: 16px;
    height: 4px;
    transform: translateY(-50%);
    background: #252830;
    border-radius: 2px;
  }

  .vt-selection {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    height: 32px;
    background: rgba(99, 102, 241, 0.2);
    border: 2px solid #6366f1;
    border-radius: 6px;
  }

  .vt-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #6366f1;
    color: #fff;
    cursor: ew-resize;
    transition: background 0.15s;
  }

  .vt-handle:hover {
    background: #7c7ff2;
  }

  .vt-handle-left {
    left: -2px;
    border-radius: 4px 0 0 4px;
  }

  .vt-handle-right {
    right: -2px;
    border-radius: 0 4px 4px 0;
  }

  .vt-playhead {
    position: absolute;
    top: 8px;
    bottom: 8px;
    width: 3px;
    background: #fff;
    border-radius: 2px;
    pointer-events: none;
    box-shadow: 0 0 8px rgba(0,0,0,0.5);
  }

  .vt-playhead::before {
    content: '';
    position: absolute;
    top: -4px;
    left: 50%;
    transform: translateX(-50%);
    border: 5px solid transparent;
    border-top-color: #fff;
  }
`;
