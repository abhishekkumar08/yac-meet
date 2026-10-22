import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarClock, CalendarPlus, Copy, Keyboard, Link2, Moon, Plus, Sun, Trash2, Video } from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, Input, List, ListRow, Menu, Modal, useNotifications, useTheme } from "@kasumi/ui";
import { parseCode } from "@shared/codes.js";
import { Logo } from "@/brand/Logo.jsx";
import { COPY } from "@/copy.js";
import { createMeeting, fetchMeetings, meetingUrl } from "@/lib/api.js";
import { toIcs } from "@/lib/helpers.js";
import { forget, personalRoom, recent, remember, savePersonalRoom, saveHostKey } from "@/lib/local.js";

const C = COPY.home;

function downloadIcs(meeting) {
  const blob = new Blob([toIcs({ ...meeting, url: meetingUrl(meeting.code) })], { type: "text/calendar" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${meeting.code}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function when(iso) {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function Home() {
  const navigate = useNavigate();
  const { notify } = useNotifications();
  const { isDark, toggleTheme } = useTheme();
  const [joinText, setJoinText] = useState("");
  const [joinError, setJoinError] = useState(null);
  const [later, setLater] = useState(null);
  const [scheduling, setScheduling] = useState(false);
  const [schedule, setSchedule] = useState({ title: "", startsAt: "" });
  const [list, setList] = useState(recent());
  const [live, setLive] = useState({});
  const [personal, setPersonal] = useState(personalRoom());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const codes = [...list.map((m) => m.code), personal].filter(Boolean);
    if (!codes.length) return;
    fetchMeetings(codes)
      .then((ms) => setLive(Object.fromEntries(ms.map((m) => [m.code, m]))))
      .catch(() => {});
  }, [list, personal]);

  const copy = (code) => {
    navigator.clipboard?.writeText(meetingUrl(code)).then(() => notify(C.copied, "success"), () => {});
  };

  async function create(body) {
    setBusy(true);
    try {
      const m = await createMeeting(body);
      saveHostKey(m.code, m.hostKey);
      remember(m);
      setList(recent());
      return m;
    } catch {
      notify(C.createFailed, "error");
      return null;
    } finally {
      setBusy(false);
    }
  }

  const instant = async () => {
    const m = await create({});
    if (m) navigate(`/${m.code}`);
  };

  const forLater = async () => {
    const m = await create({});
    if (m) setLater(m);
  };

  const makePersonal = async () => {
    const m = await create({ title: "Personal room" });
    if (m) {
      savePersonalRoom(m.code);
      setPersonal(m.code);
    }
  };

  const submitSchedule = async (e) => {
    e.preventDefault();
    const m = await create({ title: schedule.title, startsAt: new Date(schedule.startsAt).toISOString() });
    if (m) {
      setScheduling(false);
      setSchedule({ title: "", startsAt: "" });
      notify(C.scheduled, "success", { action: { label: C.download, onClick: () => downloadIcs(m) } });
    }
  };

  const join = (e) => {
    e.preventDefault();
    const code = parseCode(joinText);
    if (!code) return setJoinError(C.badCode);
    navigate(`/${code}`);
  };

  const upcoming = list.filter((m) => m.startsAt && new Date(m.startsAt).getTime() > Date.now() - 3600_000).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const past = list.filter((m) => !upcoming.includes(m));

  const row = (m) => {
    const info = live[m.code];
    return (
      <ListRow
        key={m.code}
        stackOnPhone
        title={m.title || m.code}
        description={m.startsAt ? `${when(m.startsAt)} · ${m.code}` : m.code}
        trailing={
          <div className="flex items-center gap-1">
            {info?.live && <Badge tone="success">{C.live(info.count)}</Badge>}
            {m.startsAt && <IconButton icon={CalendarPlus} label={C.download} variant="ghost" size="sm" onClick={() => downloadIcs(m)} />}
            <IconButton icon={Copy} label={C.copyLink} variant="ghost" size="sm" onClick={() => copy(m.code)} />
            <IconButton icon={Trash2} label={C.remove} variant="ghost" size="sm" onClick={() => (forget(m.code), setList(recent()))} />
            <Button size="sm" variant="outline" onClick={() => navigate(`/${m.code}`)}>
              {C.join}
            </Button>
          </div>
        }
      />
    );
  };

  return (
    <div className="min-h-full bg-canvas">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <Logo />
        <IconButton icon={isDark ? Sun : Moon} label={C.theme} variant="ghost" onClick={toggleTheme} />
      </header>
      <main className="mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-6 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-16">
        <section className="flex flex-col justify-center gap-6">
          <h1 className="text-4xl font-semibold tracking-tight text-fg sm:text-5xl">{C.title}</h1>
          <p className="max-w-lg text-lg text-fg-muted">{C.lede}</p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <Menu
              label={C.newMeeting}
              trigger={
                <Button size="lg" loading={busy}>
                  <Video className="h-5 w-5" aria-hidden="true" />
                  {C.newMeeting}
                </Button>
              }
              items={[
                { label: C.instant, icon: Plus, onSelect: instant },
                { label: C.later, icon: Link2, onSelect: forLater },
                { label: C.schedule, icon: CalendarClock, onSelect: () => setScheduling(true) },
              ]}
            />
            <form onSubmit={join} className="flex flex-1 gap-2">
              <Input
                aria-label={C.joinLabel}
                placeholder={C.joinPlaceholder}
                leading={<Keyboard className="h-4 w-4" aria-hidden="true" />}
                value={joinText}
                onChange={(e) => (setJoinText(e.target.value), setJoinError(null))}
                error={joinError}
                containerClassName="flex-1"
              />
              <Button type="submit" variant="ghost" size="lg" disabled={!joinText.trim()}>
                {C.join}
              </Button>
            </form>
          </div>
        </section>

        <section className="flex flex-col gap-6">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <h2 className="font-semibold text-fg">{C.personal}</h2>
                <p className="text-sm text-fg-muted">{personal ? meetingUrl(personal) : C.personalHint}</p>
              </div>
              {personal ? (
                <div className="flex gap-2">
                  <IconButton icon={Copy} label={C.copyLink} variant="outline" onClick={() => copy(personal)} />
                  <Button onClick={() => navigate(`/${personal}`)}>{C.start}</Button>
                </div>
              ) : (
                <Button variant="outline" onClick={makePersonal} loading={busy}>
                  {C.personalCreate}
                </Button>
              )}
            </div>
          </Card>

          {upcoming.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-fg-subtle">{C.upcoming}</h2>
              <Card padding="none">
                <List>{upcoming.map(row)}</List>
              </Card>
            </div>
          )}
          <div>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-fg-subtle">{C.recent}</h2>
            {past.length ? (
              <Card padding="none">
                <List>{past.map(row)}</List>
              </Card>
            ) : (
              <EmptyState size="sm" icon={Video} title={C.noMeetings} />
            )}
          </div>
        </section>
      </main>

      <Modal
        open={!!later}
        onClose={() => setLater(null)}
        title={C.laterTitle}
        description={C.laterBody}
        footer={<Button onClick={() => setLater(null)}>{C.done}</Button>}
      >
        {later && (
          <div className="flex items-center gap-2 rounded-lg bg-surface-muted p-3">
            <span className="flex-1 truncate font-mono text-sm text-fg" data-testid="later-link">
              {meetingUrl(later.code)}
            </span>
            <IconButton icon={Copy} label={C.copyLink} variant="ghost" onClick={() => copy(later.code)} />
          </div>
        )}
      </Modal>

      <Modal open={scheduling} onClose={() => setScheduling(false)} title={C.scheduleTitle}>
        <form className="flex flex-col gap-4" onSubmit={submitSchedule}>
          <Input label={C.scheduleName} placeholder={C.scheduleNamePlaceholder} value={schedule.title} maxLength={120} onChange={(e) => setSchedule((s) => ({ ...s, title: e.target.value }))} />
          <Input label={C.scheduleWhen} type="datetime-local" required value={schedule.startsAt} onChange={(e) => setSchedule((s) => ({ ...s, startsAt: e.target.value }))} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setScheduling(false)}>
              {C.cancel}
            </Button>
            <Button type="submit" loading={busy} disabled={!schedule.startsAt}>
              {C.scheduleSave}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
