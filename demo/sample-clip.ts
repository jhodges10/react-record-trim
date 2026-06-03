// Synthesizes a short video entirely in the browser (canvas -> captureStream ->
// MediaRecorder), producing the same kind of `video/webm` Blob a real screen
// recording yields. Lets the demo exercise the record -> trim -> export flow
// without prompting for screen-share permission.
export async function generateSampleClip(seconds = 4): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  // Opaque context (no alpha) so MediaRecorder emits plain SimpleBlocks, exactly
  // like a real (opaque) screen recording — an alpha channel would instead
  // produce BlockGroup/BlockAdditional frames the demuxer doesn't target.
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("2D canvas context unavailable");

  const stream = canvas.captureStream(30);
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const done = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
  });

  recorder.start();
  const start = performance.now();

  const draw = () => {
    const t = (performance.now() - start) / 1000;
    const hue = (t * 70) % 360;
    ctx.fillStyle = `hsl(${hue}, 65%, 45%)`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // A moving circle so trimming to different ranges is visibly different.
    const cx = canvas.width / 2 + Math.sin(t * 1.5) * 360;
    const cy = canvas.height / 2 + Math.cos(t * 1.5) * 160;
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.beginPath();
    ctx.arc(cx, cy, 60, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "white";
    ctx.font = "bold 120px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${t.toFixed(1)}s`, canvas.width / 2, canvas.height / 2);

    if (t < seconds) {
      requestAnimationFrame(draw);
    } else {
      recorder.stop();
    }
  };
  draw();

  return done;
}
