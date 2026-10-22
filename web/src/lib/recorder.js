/*
 * Local recording: draws every visible tile's <video> onto one canvas and
 * mixes every audio track, then MediaRecorder writes a .webm that the
 * host's browser saves to disk. Nothing is uploaded.
 */
import { gridFor } from "@/lib/helpers.js";
import { audioContext } from "@/lib/audio.js";

const W = 1280;
const H = 720;

export function startRecording({ root, audioStreams, fileName }) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const ac = audioContext();
  const mix = ac.createMediaStreamDestination();
  const sources = [];

  const addAudio = (stream) => {
    if (!stream?.getAudioTracks().length) return;
    const s = ac.createMediaStreamSource(stream);
    s.connect(mix);
    sources.push(s);
  };
  audioStreams.forEach(addAudio);

  let running = true;
  const draw = () => {
    if (!running) return;
    const videos = [...root.querySelectorAll("video[data-record]")].filter((v) => v.videoWidth);
    ctx.fillStyle = "#0b0f17";
    ctx.fillRect(0, 0, W, H);
    const { cols, rows } = gridFor(videos.length, W, H);
    const tw = W / cols;
    const th = H / rows;
    videos.forEach((v, i) => {
      const x = (i % cols) * tw;
      const y = Math.floor(i / cols) * th;
      const scale = Math.min(tw / v.videoWidth, th / v.videoHeight);
      const dw = v.videoWidth * scale;
      const dh = v.videoHeight * scale;
      ctx.drawImage(v, x + (tw - dw) / 2, y + (th - dh) / 2, dw, dh);
    });
    setTimeout(draw, 1000 / 24);
  };
  draw();

  const stream = new MediaStream([...canvas.captureStream(24).getVideoTracks(), ...mix.stream.getAudioTracks()]);
  const type = ["video/webm;codecs=vp9,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(1000);

  return {
    addAudio,
    stop() {
      return new Promise((resolve) => {
        recorder.onstop = () => {
          running = false;
          sources.forEach((s) => s.disconnect());
          const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = fileName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          resolve();
        };
        recorder.stop();
      });
    },
  };
}
