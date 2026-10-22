/* Per-browser conveniences in localStorage. Every access tolerates blocked storage. */

const KEY = "yac-meet";

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

function write(patch) {
  const next = { ...read(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: keep going without persistence */
  }
  return next;
}

export function clientId() {
  const s = read();
  if (s.clientId) return s.clientId;
  return write({ clientId: crypto.randomUUID() }).clientId;
}

export const savedName = () => read().name ?? "";
export const saveName = (name) => write({ name });
export const prefs = () => read().prefs ?? {};
export const savePrefs = (patch) => write({ prefs: { ...prefs(), ...patch } });

export const hostKeyFor = (code) => read().hostKeys?.[code] ?? null;
export const saveHostKey = (code, key) => write({ hostKeys: { ...read().hostKeys, [code]: key } });

export const personalRoom = () => read().personal ?? null;
export const savePersonalRoom = (code) => write({ personal: code });

export function recent() {
  return read().recent ?? [];
}

export function remember(meeting) {
  const list = recent().filter((m) => m.code !== meeting.code);
  write({ recent: [{ code: meeting.code, title: meeting.title, startsAt: meeting.startsAt ?? null, at: Date.now() }, ...list].slice(0, 20) });
}

export const forget = (code) => write({ recent: recent().filter((m) => m.code !== code) });
