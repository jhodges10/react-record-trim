import { useMemo, useState } from "react";
import { type ExportCodecId, fitDimensions, RESOLUTION_PRESETS } from "../src";

export interface FormatOption {
  id: string;
  label: string;
  codec?: ExportCodecId;
  extension: "mp4" | "webm";
}

export interface ExportSelection {
  codec?: ExportCodecId;
  maxWidth?: number;
  maxHeight?: number;
  extension: "mp4" | "webm";
}

interface ExportDialogProps {
  open: boolean;
  sourceWidth: number;
  sourceHeight: number;
  formats: FormatOption[];
  converting: boolean;
  progress: number;
  onCancel: () => void;
  onConfirm: (selection: ExportSelection) => void;
}

export function ExportDialog({
  open,
  sourceWidth,
  sourceHeight,
  formats,
  converting,
  progress,
  onCancel,
  onConfirm,
}: ExportDialogProps) {
  const [formatId, setFormatId] = useState(formats[0]?.id ?? "source");
  const [resId, setResId] = useState("original");

  // Only offer presets that actually downscale this source, with the real
  // output dimensions shown.
  const resolutions = useMemo(() => {
    if (!sourceWidth || !sourceHeight) return [];
    return RESOLUTION_PRESETS.filter((p) => {
      if (p.maxWidth === null || p.maxHeight === null) return true;
      return sourceWidth > p.maxWidth || sourceHeight > p.maxHeight;
    }).map((p) => {
      const dims = fitDimensions(
        sourceWidth,
        sourceHeight,
        p.maxWidth,
        p.maxHeight,
      );
      return { ...p, dims };
    });
  }, [sourceWidth, sourceHeight]);

  if (!open) return null;

  const format = formats.find((f) => f.id === formatId) ?? formats[0];
  const preset = resolutions.find((r) => r.id === resId) ?? resolutions[0];

  // No codec change and no downscale → nothing to transcode, it's a plain save.
  const noConversion = !format?.codec && preset?.id === "original";

  const handleConfirm = () => {
    if (!format) return;
    onConfirm({
      codec: format.codec,
      maxWidth: preset?.maxWidth ?? undefined,
      maxHeight: preset?.maxHeight ?? undefined,
      extension: format.extension,
    });
  };

  return (
    <div
      className="dialog-overlay"
      onClick={(e) => {
        // Close only when the backdrop itself (not the dialog) is clicked.
        if (e.target === e.currentTarget && !converting) onCancel();
      }}
      onKeyDown={(e) => e.key === "Escape" && !converting && onCancel()}
      role="presentation"
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Export options"
      >
        <h2 className="dialog-title">Export options</h2>

        <label className="field">
          <span className="field-label">Format</span>
          <select
            className="select"
            value={formatId}
            disabled={converting}
            onChange={(e) => setFormatId(e.target.value)}
          >
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field-label">Resolution</span>
          <select
            className="select"
            value={resId}
            disabled={converting}
            onChange={(e) => setResId(e.target.value)}
          >
            {resolutions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id === "original"
                  ? `Original · ${r.dims.width}×${r.dims.height}`
                  : `${r.label} · ${r.dims.width}×${r.dims.height}`}
              </option>
            ))}
          </select>
        </label>

        {converting ? (
          <div className="dialog-progress">
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>
            <span className="progress-label">
              Encoding… {Math.round(progress * 100)}%
            </span>
          </div>
        ) : (
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleConfirm}
            >
              {noConversion ? "Download original" : "Convert & download"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
