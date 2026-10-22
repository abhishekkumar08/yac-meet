import { backoff } from "@/lib/helpers.js";

const FINAL_ERRORS = new Set(["not_found", "ended", "locked", "removed", "full", "invalid"]);

/* The resume token lives only in memory: a reload rejoins with the same clientId, which replaces the old seat. */
export function connectRoom({ code, clientId, name, audio, video, onMessage, onStatus }) {
  let session = null;
  let ws = null;
  let attempt = 0;
  let stopped = false;
  let timer = null;

  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

  const remember = (value) => (session = value);

  function open() {
    onStatus(attempt === 0 ? "connecting" : "reconnecting");
    ws = new WebSocket(url);
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: "join", code, clientId, name, audio, video, session }));
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.t === "joined" || msg.t === "waiting") {
        attempt = 0;
        remember(msg.session);
        onStatus("open");
      }
      if (msg.t === "kicked" || (msg.t === "error" && !msg.action && FINAL_ERRORS.has(msg.code))) {
        stopped = true;
        remember(null);
      }
      onMessage(msg);
    };
    ws.onclose = () => {
      if (stopped) return onStatus("closed");
      onStatus("reconnecting");
      timer = setTimeout(open, backoff(attempt++));
    };
  }

  open();

  const send = (msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));
  return {
    act: (action) => send({ t: "act", action }),
    signal: (to, data) => send({ t: "signal", to, data }),
    leave() {
      send({ t: "leave" });
      this.close();
    },
    close() {
      stopped = true;
      clearTimeout(timer);
      remember(null);
      ws?.close();
    },
  };
}
