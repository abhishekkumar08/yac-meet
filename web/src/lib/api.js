async function request(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: method === "GET" ? {} : { "content-type": "application/json" },
    body: body === undefined ? (method === "GET" ? undefined : "{}") : JSON.stringify(body),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `HTTP ${res.status}`), { status: res.status, code: data?.error });
  return data;
}

export const api = {
  me: () => request("/api/me"),
  signUp: (body) => request("/api/auth/signup", { method: "POST", body }),
  signIn: (body) => request("/api/auth/signin", { method: "POST", body }),
  signOut: () => request("/api/auth/signout", { method: "POST" }),
  rename: (name) => request("/api/me", { method: "PATCH", body: { name } }),
  changePassword: (current, next) => request("/api/me/password", { method: "POST", body: { current, next } }),
  beginTotp: () => request("/api/me/totp/begin", { method: "POST" }),
  confirmTotp: (code) => request("/api/me/totp/confirm", { method: "POST", body: { code } }),
  disableTotp: (code) => request("/api/me/totp/disable", { method: "POST", body: { code } }),
  newFeed: () => request("/api/me/feed", { method: "POST" }),
  createMeeting: (body) => request("/api/meetings", { method: "POST", body }),
  myMeetings: () => request("/api/meetings/mine"),
  deleteMeeting: (code) => request(`/api/meetings/${code}`, { method: "DELETE" }),
  getMeeting: (code) => request(`/api/meetings/${code}`),
  fetchMeetings: (codes) => request(`/api/meetings?codes=${codes.join(",")}`),
  recordings: () => request("/api/recordings"),
  deleteRecording: (id) => request(`/api/recordings/${id}`, { method: "DELETE" }),
  startRecording: (code) => request("/api/recordings", { method: "POST", body: { code, mime: "video/webm" } }),
  finishRecording: (id, durationMs) => request(`/api/recordings/${id}/finish`, { method: "POST", body: { durationMs } }),
  async uploadChunk(id, blob) {
    const res = await fetch(`/api/recordings/${id}/chunks`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: blob });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  },
};

export const recordingUrl = (id, download = false) => `/api/recordings/${id}/file${download ? "?download=1" : ""}`;

export const meetingUrl = (code) => `${location.origin}/${code}`;
