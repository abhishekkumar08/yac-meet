/*
 * Prometheus text metrics, no library: counters and gauges with fixed label sets.
 */
export function createMetrics() {
  const counters = new Map();
  const gauges = new Map();
  const key = (name, labels) => `${name}${labels ? `{${Object.entries(labels).map(([k, v]) => `${k}="${String(v).replace(/["\\\n]/g, "_")}"`).join(",")}}` : ""}`;
  const help = {
    http_requests_total: "HTTP requests by route group and status class",
    signins_total: "Sign-in attempts by result",
    meetings_live: "Meetings with at least one person inside",
    participants_live: "People inside meetings",
    ws_connections: "Open WebSocket connections",
    quality_capped_rooms: "Rooms whose video layer is capped below 720p",
    process_resident_memory_bytes: "Resident memory",
    up: "1 while the server is running",
  };
  return {
    inc(name, labels, by = 1) {
      const k = key(name, labels);
      counters.set(k, (counters.get(k) ?? 0) + by);
    },
    set(name, value, labels) {
      gauges.set(key(name, labels), value);
    },
    render(extra = {}) {
      for (const [name, value] of Object.entries(extra)) gauges.set(name, value);
      gauges.set("process_resident_memory_bytes", process.memoryUsage().rss);
      gauges.set("up", 1);
      const lines = [];
      const seen = new Set();
      for (const [map, type] of [[counters, "counter"], [gauges, "gauge"]]) {
        for (const [k, v] of [...map].sort(([a], [b]) => (a < b ? -1 : 1))) {
          const name = k.split("{")[0];
          if (!seen.has(name)) {
            seen.add(name);
            if (help[name]) lines.push(`# HELP ${name} ${help[name]}`);
            lines.push(`# TYPE ${name} ${type}`);
          }
          lines.push(`${k} ${v}`);
        }
      }
      return `${lines.join("\n")}\n`;
    },
  };
}
