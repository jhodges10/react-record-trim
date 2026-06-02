import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RecordingStatus,
  ScreenRecorderOptions,
  ScreenRecorderResult,
} from "../types";

const DEFAULT_MIME_TYPE = "video/webm;codecs=vp9";

export function useScreenRecorder(
  options: ScreenRecorderOptions = {},
): ScreenRecorderResult {
  const {
    mimeType = DEFAULT_MIME_TYPE,
    videoBitsPerSecond,
    preferCurrentTab = true,
  } = options;

  const [status, setStatus] = useState<RecordingStatus>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(0);
  const blobUrlRef = useRef<string | null>(null);

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, []);

  const reset = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setStatus("idle");
    setElapsedSeconds(0);
    setBlob(null);
    setBlobUrl(null);
    setError(null);
    chunksRef.current = [];
  }, []);

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      setStatus("stopping");
      recorder.stop();
    }
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError("Screen recording is not supported in this browser.");
      return;
    }

    setError(null);
    setStatus("requesting");

    // Revoke previous blob URL
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setBlob(null);
    setBlobUrl(null);

    try {
      const displayMediaOptions: DisplayMediaStreamOptions = {
        video: {
          displaySurface: "browser" as const,
        },
        audio: false,
      };

      // Apply optional hints (Chrome-specific, ignored by other browsers)
      if (preferCurrentTab) {
        Object.assign(displayMediaOptions, {
          preferCurrentTab: true,
          selfBrowserSurface: "include",
          surfaceSwitching: "exclude",
          systemAudio: "exclude",
        });
      }

      const stream =
        await navigator.mediaDevices.getDisplayMedia(displayMediaOptions);

      chunksRef.current = [];

      const recorderOptions: MediaRecorderOptions = { mimeType };
      if (videoBitsPerSecond) {
        recorderOptions.videoBitsPerSecond = videoBitsPerSecond;
      }

      const recorder = new MediaRecorder(stream, recorderOptions);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        for (const t of stream.getTracks()) t.stop();

        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }

        const recordedBlob = new Blob(chunksRef.current, {
          type: "video/webm",
        });
        const url = URL.createObjectURL(recordedBlob);
        blobUrlRef.current = url;

        setBlob(recordedBlob);
        setBlobUrl(url);
        setStatus("stopped");
      };

      // Handle user clicking browser's "Stop sharing" button
      stream.getVideoTracks()[0].onended = () => {
        if (recorder.state === "recording") {
          recorder.stop();
        }
      };

      recorder.start();
      setStatus("recording");

      // Start elapsed timer
      startTimeRef.current = Date.now();
      setElapsedSeconds(0);
      timerRef.current = setInterval(() => {
        setElapsedSeconds(
          Math.floor((Date.now() - startTimeRef.current) / 1000),
        );
      }, 1000);
    } catch (err) {
      // User cancelled the picker — not an error
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setStatus("idle");
        return;
      }
      setError(
        err instanceof Error ? err.message : "Failed to start recording",
      );
      setStatus("idle");
    }
  }, [mimeType, videoBitsPerSecond, preferCurrentTab]);

  return { status, elapsedSeconds, blob, blobUrl, error, start, stop, reset };
}
