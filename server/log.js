/*
 * Structured JSON logs on stdout, one object per line. Never pass personal data
 * (names, emails, IPs, meeting titles, message text): ids and counts only.
 * Error reporting goes through one hook; the default reporter logs. A hosted
 * service (an owner decision) would replace reportError via setErrorReporter.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "warn" : "info")] ?? 20;

export function log(level, msg, fields = {}) {
  if ((LEVELS[level] ?? 20) < threshold) return;
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields })}\n`);
}

let reporter = (err, context) => log("error", "error", { err: err?.name ?? "Error", message: String(err?.message ?? "").slice(0, 200), ...context });

export const setErrorReporter = (fn) => {
  reporter = fn;
};

export function reportError(err, context = {}) {
  try {
    reporter(err, context);
  } catch {
    /* a broken reporter must never take the server down */
  }
}
