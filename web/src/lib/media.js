export async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  const pick = (kind) => all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ value: d.deviceId, label: d.label || `${kind} ${i + 1}` }));
  return { cameras: pick("videoinput"), mics: pick("audioinput"), speakers: pick("audiooutput") };
}

export async function getCameraTrack(deviceId) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } },
  });
  return stream.getVideoTracks()[0];
}

export async function getMicTrack(deviceId, { noiseSuppression = true } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: deviceId ? { exact: deviceId } : undefined, noiseSuppression, echoCancellation: true, autoGainControl: true },
  });
  return stream.getAudioTracks()[0];
}

export async function getScreenTrack() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false });
  return stream.getVideoTracks()[0];
}

export function mediaErrorKey(err) {
  if (err?.name === "NotAllowedError" || err?.name === "SecurityError") return "denied";
  if (err?.name === "NotFoundError" || err?.name === "OverconstrainedError") return "missing";
  if (err?.name === "NotReadableError") return "busy";
  return "failed";
}

/* ---------- background effects ---------- */

let segmenterPromise = null;

function loadSegmenter() {
  segmenterPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/mediapipe/selfie_segmentation.js";
    script.onload = () => {
      const seg = new window.SelfieSegmentation({ locateFile: (f) => `/mediapipe/${f}` });
      seg.setOptions({ modelSelection: 1 });
      seg.initialize().then(() => resolve(seg), reject);
    };
    script.onerror = () => reject(new Error("segmenter failed to load"));
    document.head.appendChild(script);
  });
  return segmenterPromise;
}

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

function drawCover(ctx, img, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/*
 * camera track ─► <video> ─► segmenter ─► canvas (person over blur/image) ─► captureStream track
 * Returns { track, stop }. Runs only while an effect is on.
 */
export async function applyBackground(source, effect) {
  const seg = await loadSegmenter();
  const bg = effect.type === "image" ? await loadImage(effect.src) : null;
  const { width = 1280, height = 720 } = source.getSettings();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([source]);
  await video.play();

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  let running = true;

  seg.onResults((r) => {
    if (!running) return;
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(r.segmentationMask, 0, 0, width, height);
    ctx.globalCompositeOperation = "source-in";
    ctx.drawImage(r.image, 0, 0, width, height);
    ctx.globalCompositeOperation = "destination-over";
    if (bg) drawCover(ctx, bg, width, height);
    else {
      ctx.filter = `blur(${effect.strength ?? 14}px)`;
      ctx.drawImage(r.image, 0, 0, width, height);
    }
    ctx.restore();
  });

  const loop = async () => {
    if (!running) return;
    if (video.readyState >= 2) await seg.send({ image: video }).catch(() => {});
    video.requestVideoFrameCallback(loop);
  };
  video.requestVideoFrameCallback(loop);

  const track = canvas.captureStream(24).getVideoTracks()[0];
  return {
    track,
    stop() {
      running = false;
      track.stop();
      video.srcObject = null;
    },
  };
}

function gradient(stops, angle = 0) {
  const c = document.createElement("canvas");
  c.width = 1280;
  c.height = 720;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 1280 * Math.cos(angle), 720 + 720 * Math.sin(angle));
  stops.forEach((color, i) => g.addColorStop(i / (stops.length - 1), color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1280, 720);
  return c.toDataURL("image/jpeg", 0.9);
}

export function backgroundImages() {
  return [
    { id: "dusk", label: "Dusk", src: gradient(["#1e3a8a", "#7c3aed", "#f472b6"]) },
    { id: "sea", label: "Sea", src: gradient(["#0f766e", "#38bdf8", "#e0f2fe"], 0.6) },
    { id: "sand", label: "Sand", src: gradient(["#fde68a", "#f59e0b", "#92400e"], -0.4) },
    { id: "slate", label: "Slate", src: gradient(["#0f172a", "#334155", "#64748b"]) },
  ];
}
