import { useCallback, useState } from "react";
import {
  createTrimmerExporter,
  type TrimState,
  useScreenRecorder,
  VideoTrimmer,
} from "../src";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const recorder = useScreenRecorder();
  const [trimState, setTrimState] = useState<TrimState | null>(null);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; size: number } | null>(
    null,
  );

  const handleExport = useCallback(async () => {
    if (!recorder.blobUrl) return;
    setExporting(true);
    setProgress(0);
    try {
      const exporter = createTrimmerExporter(
        recorder.blobUrl,
        trimState,
        setProgress,
      );
      const blob = await exporter();
      setResult({ url: URL.createObjectURL(blob), size: blob.size });
    } finally {
      setExporting(false);
    }
  }, [recorder.blobUrl, trimState]);

  const handleReset = useCallback(() => {
    if (result) URL.revokeObjectURL(result.url);
    setResult(null);
    setTrimState(null);
    setProgress(0);
    recorder.reset();
  }, [recorder, result]);

  return (
    <main className="page">
      <header className="page-header">
        <h1>react-record-trim</h1>
        <p>
          Capture your screen with <code>useScreenRecorder()</code>, then trim
          it frame-accurately with <code>&lt;VideoTrimmer /&gt;</code> — all in
          the browser, no server, no uploads.
        </p>
      </header>

      <section className="panel">
        {recorder.status === "idle" && (
          <div className="empty">
            <button
              type="button"
              className="btn btn-primary"
              onClick={recorder.start}
            >
              ● Record screen
            </button>
            <p className="hint">
              You'll be prompted to pick a screen, window, or tab.
            </p>
          </div>
        )}

        {recorder.status === "requesting" && (
          <p className="hint">Waiting for screen-share permission…</p>
        )}

        {recorder.status === "recording" && (
          <div className="recording-bar">
            <span className="rec-dot" />
            <span className="rec-time">
              Recording — {recorder.elapsedSeconds}s
            </span>
            <button
              type="button"
              className="btn btn-stop"
              onClick={recorder.stop}
            >
              ■ Stop
            </button>
          </div>
        )}

        {recorder.status === "stopped" && recorder.blobUrl && !result && (
          <div className="trimmer-wrap">
            <div className="trimmer">
              <VideoTrimmer
                source={recorder.blobUrl}
                onStateChange={setTrimState}
                onError={(err) => console.error(err)}
              />
            </div>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={handleReset}
                disabled={exporting}
              >
                Discard
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleExport}
                disabled={exporting}
              >
                {exporting
                  ? `Encoding… ${Math.round(progress * 100)}%`
                  : trimState?.isFullDuration
                    ? "Export full video"
                    : "Export selection"}
              </button>
            </div>
          </div>
        )}

        {result && (
          <div className="result">
            <video className="result-video" src={result.url} controls />
            <div className="result-meta">
              <span>Trimmed output — {formatBytes(result.size)}</span>
              <div className="actions">
                <a className="btn" href={result.url} download="recording.mp4">
                  Download
                </a>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleReset}
                >
                  Record another
                </button>
              </div>
            </div>
          </div>
        )}

        {recorder.error && <p className="error">{recorder.error}</p>}
      </section>

      <footer className="page-footer">
        <a href="https://github.com/jhodges10/react-record-trim">GitHub</a>
        <span>·</span>
        <span>MIT</span>
      </footer>
    </main>
  );
}
