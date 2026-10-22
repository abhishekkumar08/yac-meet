import { toIcs } from "../web/src/lib/helpers.js";

/* One calendar with every scheduled meeting: reuses the single-event builder and merges the VEVENTs. */
export function calendarFeed(meetings, origin) {
  const events = meetings.map((m) => {
    const one = toIcs({ title: m.title, startsAt: m.startsAt, url: `${origin}/${m.code}`, code: m.code });
    return one.slice(one.indexOf("BEGIN:VEVENT"), one.indexOf("END:VCALENDAR"));
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//YAC//yac meet//EN", "X-WR-CALNAME:yac meet", ""].join("\r\n") + events.join("") + "END:VCALENDAR\r\n";
}
