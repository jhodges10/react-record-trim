import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createTrimmerExporter,
  detectSupportedCodecs,
  type ExportCodec,
  type TrimState,
  useScreenRecorder,
  VideoTrimmer,
} from "../src";
import {
  ExportDialog,
  type ExportSelection,
  type FormatOption,
} from "./ExportDialog";
import { generateSampleClip } from "./sample-clip";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function App() {
  const recorder = useScreenRecorder();
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [trimState, setTrimState] = useState<TrimState | null>(null);
  const [sourceSize, setSourceSize] = useState({ width: 0, height: 0 });
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; size: number } | null>(
    null,
  );

  // Detect which codecs this browser can natively encode (for the dialog).
  const [supportedCodecs, setSupportedCodecs] = useState<ExportCodec[]>([]);
  useEffect(() => {
    detectSupportedCodecs().then(setSupportedCodecs);
  }, []);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [converting, setConverting] = useState(false);
  const [convertProgress, setConvertProgress] = useState(0);

  const previewUrl = recorder.blobUrl ?? sampleUrl;
  const showTrimmer =
    !result &&
    !!previewUrl &&
    (recorder.status === "stopped" || sampleUrl !== null);

  const formats: FormatOption[] = useMemo(
    () => [
      {
        id: "source",
        label: "WebM (source · fastest)",
        codec: undefined,
        extension: "webm",
      },
      ...supportedCodecs.map((c) => ({
        id: c.id,
        label: `${c.label} · .${c.extension}`,
        codec: c.id,
        extension: c.extension,
      })),
    ],
    [supportedCodecs],
  );

  const handleSample = useCallback(async () => {
    setGenerating(true);
    try {
      const blob = await generateSampleClip();
      setSampleUrl(URL.createObjectURL(blob));
    } finally {
      setGenerating(false);
    }
  }, []);

  // "Export" produces a quick native-format preview of the trimmed clip.
  const handleExport = useCallback(async () => {
    if (!previewUrl) return;
    setExporting(true);
    setProgress(0);
    try {
      const exporter = createTrimmerExporter(
        previewUrl,
        trimState,
        setProgress,
      );
      const blob = await exporter();
      setResult({ url: URL.createObjectURL(blob), size: blob.size });
    } finally {
      setExporting(false);
    }
  }, [previewUrl, trimState]);

  // Dialog confirm: transcode/downscale from the original source, then download.
  const handleConfirmExport = useCallback(
    async (sel: ExportSelection) => {
      if (!previewUrl) return;
      setConverting(true);
      setConvertProgress(0);
      try {
        const exporter = createTrimmerExporter(previewUrl, trimState, {
          codec: sel.codec,
          maxWidth: sel.maxWidth,
          maxHeight: sel.maxHeight,
          onProgress: setConvertProgress,
        });
        const blob = await exporter();
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        triggerDownload(blob, `recording.${ext}`);
        setDialogOpen(false);
      } finally {
        setConverting(false);
      }
    },
    [previewUrl, trimState],
  );

  const handleReset = useCallback(() => {
    if (result) URL.revokeObjectURL(result.url);
    if (sampleUrl) URL.revokeObjectURL(sampleUrl);
    setSampleUrl(null);
    setResult(null);
    setTrimState(null);
    setSourceSize({ width: 0, height: 0 });
    setProgress(0);
    setDialogOpen(false);
    recorder.reset();
  }, [recorder, result, sampleUrl]);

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
        {recorder.status === "idle" && !showTrimmer && !result && (
          <div className="empty">
            <div className="actions" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={recorder.start}
              >
                ● Record screen
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleSample}
                disabled={generating}
              >
                {generating ? "Generating…" : "Try a sample clip"}
              </button>
            </div>
            <p className="hint">
              Record prompts for a screen, window, or tab — or generate a sample
              clip to try trimming right away.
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

        {showTrimmer && previewUrl && (
          <div className="trimmer-wrap">
            <div className="trimmer">
              <VideoTrimmer
                source={previewUrl}
                onStateChange={setTrimState}
                onLoad={(info) =>
                  setSourceSize({ width: info.width, height: info.height })
                }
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
              <span>
                Trimmed preview — {formatBytes(result.size)}
                {sourceSize.width
                  ? ` · ${sourceSize.width}×${sourceSize.height}`
                  : ""}
              </span>
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setDialogOpen(true)}
                >
                  Download…
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleReset}
                >
                  Start over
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

      <ExportDialog
        open={dialogOpen}
        sourceWidth={sourceSize.width}
        sourceHeight={sourceSize.height}
        formats={formats}
        converting={converting}
        progress={convertProgress}
        onCancel={() => setDialogOpen(false)}
        onConfirm={handleConfirmExport}
      />
    </main>
  );
}
