async function request(path, init) {
  const res = await fetch(path, init);
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

export const createMeeting = (body) => request("/api/meetings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const getMeeting = (code) => request(`/api/meetings/${code}`);
export const fetchMeetings = (codes) => request(`/api/meetings?codes=${codes.join(",")}`);
export const meetingUrl = (code) => `${location.origin}/${code}`;
