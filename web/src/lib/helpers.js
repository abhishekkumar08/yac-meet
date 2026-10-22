export function gridFor(n, width, height) {
  let best = { cols: 1, rows: 1, w: 0 };
  for (let cols = 1; cols <= Math.max(n, 1); cols++) {
    const rows = Math.ceil(Math.max(n, 1) / cols);
    const w = Math.min(width / cols, (height / rows) * (16 / 9));
    if (w >= best.w) best = { cols, rows, w };
  }
  return { cols: best.cols, rows: best.rows };
}

export const backoff = (attempt) => Math.min(250 * 2 ** attempt, 5000);

export function bitrateFor(peers) {
  if (peers <= 2) return 1_500_000;
  if (peers <= 4) return 1_000_000;
  if (peers <= 5) return 700_000;
  return 400_000;
}

const icsText = (s) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
const icsDate = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function toIcs({ title, startsAt, url, code }) {
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//YAC//yac meet//EN",
    "BEGIN:VEVENT",
    `UID:${code}@yac-meet`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(title)}`,
    `DESCRIPTION:${icsText(`Join: ${url}`)}`,
    `URL:${url}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

const SPEAKING = 0.05;

export function louder(levels, current) {
  let best = null;
  let max = SPEAKING;
  for (const [id, level] of Object.entries(levels)) {
    if (level > max) {
      max = level;
      best = id;
    }
  }
  return best ?? current;
}

export function formatElapsed(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function wantedPeers(room) {
  if (!room) return [];
  const me = room.participants.find((p) => p.id === room.you);
  return room.participants.filter((p) => p.id !== room.you && p.connected && p.breakout === (me?.breakout ?? null)).map((p) => p.id);
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const formatTime = (ts) => timeFormat.format(new Date(ts));

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* Gallery order: most recent speakers first, then join order; one page of maxTiles at a time. */
export function arrangeGallery(people, { meId = null, lastSpoke = {}, maxTiles = 16, hideNoVideo = false, page = 0 }) {
  const shown = hideNoVideo ? people.filter((p) => p.id === meId || p.video) : people;
  const sorted = [...shown].sort((a, b) => (lastSpoke[b.id] ?? -1) - (lastSpoke[a.id] ?? -1) || a.joinedAt - b.joinedAt);
  const pages = Math.max(1, Math.ceil(sorted.length / maxTiles));
  const at = Math.min(Math.max(page, 0), pages - 1);
  return { ids: sorted.slice(at * maxTiles, (at + 1) * maxTiles).map((p) => p.id), others: people.length - shown.length, pages, page: at };
}
