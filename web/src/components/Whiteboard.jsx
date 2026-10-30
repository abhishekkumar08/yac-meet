import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Download, Eraser, Trash2, Undo2, X } from "lucide-react";
import { IconButton, SegmentedControl, cn } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { isMod } from "@shared/room.js";

const W = COPY.whiteboard;
const PAPER = "#ffffff";
const INKS = [
  { value: "#111827", label: W.colors.black },
  { value: "#dc2626", label: W.colors.red },
  { value: "#2563eb", label: W.colors.blue },
  { value: "#16a34a", label: W.colors.green },
  { value: "#f59e0b", label: W.colors.orange },
];
const SIZES = [
  { value: "3", label: W.sizes.fine },
  { value: "6", label: W.sizes.medium },
  { value: "14", label: W.sizes.bold },
];
const MAX_POINTS = 300;

/* Widths are in board units: 1000 units across, so lines scale with the canvas. */
function paint(ctx, stroke, size) {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = (stroke.width * size.w) / 1000;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  const { points } = stroke;
  const { w, h } = size;
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (i) ctx.lineTo(pt[0] * w, pt[1] * h);
    else ctx.moveTo(pt[0] * w, pt[1] * h);
  }
  ctx.stroke();
}

export function Whiteboard({ m }) {
  const { room, me } = m;
  const canvas = useRef(null);
  const box = useRef(null);
  const drawing = useRef(null);
  const [size, setSize] = useState({ w: 1280, h: 720 });
  const [ink, setInk] = useState(INKS[0].value);
  const [width, setWidth] = useState("6");
  const [erasing, setErasing] = useState(false);
  const owner = room.whiteboard.by === me.id || isMod(me);

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const { width: bw, height: bh } = e.contentRect;
      const w = Math.min(bw, (bh * 16) / 9);
      setSize({ w: Math.round(w), h: Math.round((w * 9) / 16) });
    });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = canvas.current;
    const dpr = window.devicePixelRatio || 1;
    if (el.width !== size.w * dpr || el.height !== size.h * dpr) {
      el.width = size.w * dpr;
      el.height = size.h * dpr;
    }
    const ctx = el.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, size.w, size.h);
    m.board.forEach((st) => paint(ctx, st, size));
  }, [m.board, size]);

  const point = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  const down = (e) => {
    canvas.current.setPointerCapture(e.pointerId);
    drawing.current = { color: erasing ? PAPER : ink, width: erasing ? 24 : Number(width), points: [point(e)] };
  };

  const move = (e) => {
    const d = drawing.current;
    if (!d) return;
    const p = point(e);
    const last = d.points[d.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.002) return;
    d.points.push(p);
    paint(canvas.current.getContext("2d"), { ...d, points: [last, p] }, size);
  };

  const up = () => {
    const d = drawing.current;
    drawing.current = null;
    if (!d || d.points.length < 2) return;
    for (let i = 0; i < d.points.length - 1; i += MAX_POINTS - 1) {
      m.act({ type: "wb.stroke", color: d.color, width: d.width, points: d.points.slice(i, i + MAX_POINTS) });
    }
  };

  const save = () => {
    const a = document.createElement("a");
    a.href = canvas.current.toDataURL("image/png");
    a.download = `yac-meet-${room.code}-whiteboard.png`;
    a.click();
  };

  return (
    <div className="flex h-full flex-col gap-2" data-testid="whiteboard">
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface px-3 py-2">
        <div className="flex gap-1" role="group" aria-label={W.ink}>
          {INKS.map((c) => (
            <IconButton
              key={c.value}
              label={c.label}
              size="sm"
              variant="ghost"
              pressed={!erasing && ink === c.value}
              onClick={() => (setInk(c.value), setErasing(false))}
              icon={() => <span className="block h-4 w-4 rounded-full" style={{ background: c.value }} />}
            />
          ))}
        </div>
        <IconButton icon={Eraser} label={W.eraser} size="sm" variant="ghost" pressed={erasing} onClick={() => setErasing((v) => !v)} />
        <SegmentedControl label={W.size} options={SIZES} value={width} onChange={setWidth} />
        <span className="flex-1" />
        <IconButton icon={Undo2} label={W.undo} size="sm" variant="ghost" onClick={() => m.act({ type: "wb.undo" })} />
        <IconButton icon={Download} label={W.save} size="sm" variant="ghost" onClick={save} />
        {owner && <IconButton icon={Trash2} label={W.clear} size="sm" variant="ghost" onClick={() => m.act({ type: "wb.clear" })} />}
        {owner && <IconButton icon={X} label={W.close} size="sm" variant="ghost" onClick={() => m.act({ type: "wb.close" })} />}
      </div>
      <div ref={box} className="flex min-h-0 flex-1 items-center justify-center">
        <canvas
          ref={canvas}
          style={{ width: size.w, height: size.h }}
          className={cn("touch-none rounded-xl shadow-raised", erasing ? "cursor-cell" : "cursor-crosshair")}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          aria-label={W.canvas}
          role="img"
        />
      </div>
    </div>
  );
}
