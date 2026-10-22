import { useEffect, useRef, useState } from "react";
import { CircleDot, X } from "lucide-react";
import { Alert, Button, IconButton, Modal } from "@kasumi/ui";
import { ControlBar } from "@/components/ControlBar.jsx";
import { LayoutDialog, SettingsDialog, ShortcutsDialog } from "@/components/Dialogs.jsx";
import { Stage } from "@/components/Stage.jsx";
import { Activities } from "@/components/panels/Activities.jsx";
import { Breakouts } from "@/components/panels/Breakouts.jsx";
import { Chat } from "@/components/panels/Chat.jsx";
import { HostControls } from "@/components/panels/HostControls.jsx";
import { Info } from "@/components/panels/Info.jsx";
import { People } from "@/components/panels/People.jsx";
import { Polls } from "@/components/panels/Polls.jsx";
import { QA } from "@/components/panels/QA.jsx";
import { COPY } from "@/copy.js";
import { useCountdown, useNow } from "@/lib/hooks.js";
import { prefs, savePrefs } from "@/lib/local.js";
import { isMod } from "@shared/room.js";

const C = COPY.controls;
const S = COPY.stage;

const PANELS = {
  info: { title: COPY.info.title, Body: Info },
  people: { title: COPY.people.title, Body: People },
  chat: { title: COPY.chat.title, Body: Chat },
  activities: { title: COPY.activities.title, Body: Activities },
  polls: { title: COPY.polls.title, Body: Polls },
  qa: { title: COPY.qa.title, Body: QA },
  breakouts: { title: COPY.breakouts.title, Body: Breakouts },
  host: { title: COPY.hostPanel.title, Body: HostControls },
};

function AudioSink({ stream, speakerId }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => {});
  }, [stream]);
  useEffect(() => {
    if (speakerId && ref.current.setSinkId) ref.current.setSinkId(speakerId).catch(() => {});
  }, [speakerId]);
  return <audio ref={ref} autoPlay data-testid="remote-audio" />;
}

function Captions({ m }) {
  const now = useNow(1000);
  const lines = Object.entries(m.captionLines)
    .filter(([, l]) => now - l.at < 6000)
    .sort((a, b) => a[1].at - b[1].at)
    .slice(-2);
  const K = COPY.captions;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 flex flex-col items-center gap-2 px-4" aria-live="polite" data-testid="captions">
      {m.me.captions &&
        lines.map(([from, l]) => (
          <p key={from} className="max-w-3xl rounded-lg bg-surface-inverse/80 px-4 py-2 text-lg text-fg-inverse">
            <span className="font-semibold">{l.name}: </span>
            {l.text}
          </p>
        ))}
      {m.captionsWanted && m.speech === "downloadable" && (
        <div className="pointer-events-auto flex max-w-xl flex-wrap items-center gap-3 rounded-xl bg-surface px-4 py-3 shadow-overlay">
          <p className="flex-1 text-sm text-fg">{K.downloadBody}</p>
          <Button size="sm" onClick={m.downloadSpeech}>
            {K.download}
          </Button>
        </div>
      )}
      {m.captionsWanted && m.speech === "downloading" && <p className="rounded-lg bg-surface px-3 py-2 text-sm text-fg shadow-overlay">{K.downloading}</p>}
      {m.me.captions && (m.speech === "unsupported" || m.speech === "unavailable") && <p className="rounded-lg bg-surface px-3 py-2 text-sm text-fg-muted shadow-overlay">{K.unsupported}</p>}
    </div>
  );
}

function Reactions({ reactions, room }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {reactions.map((r) => (
        <span key={r.id} className="ym-reaction absolute bottom-24 flex flex-col items-center" style={{ left: `${r.left}%` }}>
          <span className="text-4xl">{r.emoji}</span>
          <span className="rounded bg-surface-inverse/70 px-1.5 text-xs text-fg-inverse">{room.participants.find((p) => p.id === r.from)?.name}</span>
        </span>
      ))}
    </div>
  );
}

function BreakoutCountdown({ at }) {
  const left = useCountdown(at);
  return <span className="rounded-full bg-warning-emphasis px-3 py-1 font-medium text-fg-on-accent">{S.breakoutClosing(left)}</span>;
}

function isTyping(e) {
  const t = e.target;
  return t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
}

export function Meeting({ m, media }) {
  const { room, me } = m;
  const stageRef = useRef(null);
  const mainVideoRef = useRef(null);
  const [panel, setPanel] = useState(null);
  const [pinned, setPinned] = useState(null);
  const [view, setViewState] = useState({ mode: "auto", maxTiles: 16, hideNoVideo: false, ...prefs().view });
  const [hideSelf, setHideSelfState] = useState(!!prefs().hideSelf);
  const [dialog, setDialog] = useState(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [seenChat, setSeenChat] = useState(room.chat.length);
  const pushToTalk = useRef(false);

  const setView = (patch) =>
    setViewState((v) => {
      const next = { ...v, ...patch };
      savePrefs({ view: next });
      return next;
    });
  const setHideSelf = (v) => (setHideSelfState(v), savePrefs({ hideSelf: v }));

  useEffect(() => {
    if (panel === "chat") setSeenChat(room.chat.length);
  }, [panel, room.chat.length]);

  useEffect(() => {
    if (pinned && !room.participants.some((p) => p.id === pinned)) setPinned(null);
  }, [pinned, room.participants]);

  useEffect(() => {
    const down = (e) => {
      if (isTyping(e)) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && !e.shiftKey && key === "d") {
        e.preventDefault();
        media.setMicOn(!media.micOn);
      } else if (mod && !e.shiftKey && key === "e") {
        e.preventDefault();
        media.setCamOn(!media.camWanted);
      } else if (e.ctrlKey && e.metaKey && key === "h") {
        e.preventDefault();
        m.act({ type: "hand", up: !me.hand });
      } else if (e.ctrlKey && e.metaKey && key === "c") {
        e.preventDefault();
        setPanel("chat");
      } else if (e.ctrlKey && e.metaKey && key === "p") {
        e.preventDefault();
        setPanel("people");
      } else if (!mod && key === "c") {
        m.toggleCaptions();
      } else if (e.key === "?") {
        setDialog("shortcuts");
      } else if (e.code === "Space" && !e.repeat && !media.micOn && !mod) {
        e.preventDefault();
        pushToTalk.current = true;
        media.setMicOn(true);
      }
    };
    const up = (e) => {
      if (e.code === "Space" && pushToTalk.current) {
        pushToTalk.current = false;
        media.setMicOn(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [media, m, me.hand]);

  const pip = async () => {
    const video = mainVideoRef.current ?? stageRef.current?.querySelector("video");
    if (video) await video.requestPictureInPicture().catch(() => {});
  };

  const myRoom = room.breakouts.rooms.find((r) => r.id === me.breakout);
  const alone = room.participants.filter((p) => p.breakout === me.breakout).length === 1;
  const Panel = panel ? PANELS[panel] : null;

  return (
    <div className="dark flex h-dvh flex-col bg-canvas text-fg" data-testid="meeting">
      {m.status === "reconnecting" && (
        <Alert tone="warning" className="rounded-none">
          {S.reconnecting}
        </Alert>
      )}
      {(room.recording || room.breakouts.closesAt || myRoom) && (
        <div className="flex flex-wrap items-center justify-center gap-3 px-4 pt-3 text-sm">
          {room.recording && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-error-emphasis px-3 py-1 font-medium text-fg-on-accent" data-testid="recording-banner">
              <CircleDot className="h-4 w-4" aria-hidden="true" /> {S.recording}
            </span>
          )}
          {myRoom && (
            <span className="inline-flex items-center gap-2 rounded-full bg-surface-muted px-3 py-1 text-fg">
              {S.inBreakout(myRoom.name)}
              {(isMod(me) || room.settings.selfSelectBreakout) && (
                <Button size="xs" variant="ghost" onClick={() => m.act({ type: "breakout.join", roomId: null })}>
                  {S.returnMain}
                </Button>
              )}
            </span>
          )}
          {room.breakouts.closesAt && <BreakoutCountdown at={room.breakouts.closesAt} />}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 gap-3 p-3 sm:p-4">
        <main ref={stageRef} className="relative min-h-0 min-w-0 flex-1" aria-label={room.title}>
          <Stage m={m} media={media} view={view} pinned={pinned} setPinned={setPinned} hideSelf={hideSelf} mainVideoRef={mainVideoRef} />
          {alone && (
            <div className="pointer-events-none absolute inset-x-0 top-6 mx-auto w-fit rounded-xl bg-surface/90 px-5 py-3 text-center shadow-overlay">
              <p className="font-medium text-fg">{S.alone}</p>
              <p className="text-sm text-fg-muted">{S.aloneHint}</p>
            </div>
          )}
          <Captions m={m} />
          <Reactions reactions={m.reactions} room={room} />
        </main>
        {Panel && (
          <aside className="absolute inset-x-2 bottom-24 top-2 z-20 flex flex-col rounded-2xl bg-surface shadow-overlay sm:static sm:inset-auto sm:w-96 sm:shadow-none" aria-label={Panel.title} data-testid={`panel-body-${panel}`}>
            <div className="flex items-center justify-between px-4 pb-2 pt-4">
              <h2 className="text-lg font-semibold text-fg">{Panel.title}</h2>
              <IconButton icon={X} label={COPY.home.cancel} variant="ghost" onClick={() => setPanel(null)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <Panel.Body m={m} setPinned={setPinned} setPanel={setPanel} onRecord={() => m.toggleRecording(stageRef.current)} />
            </div>
          </aside>
        )}
      </div>

      <ControlBar
        m={m}
        media={media}
        panel={panel}
        setPanel={setPanel}
        onLeave={() => (me.role === "host" ? setConfirmLeave(true) : m.leave())}
        openDialog={setDialog}
        onRecord={() => m.toggleRecording(stageRef.current)}
        hideSelf={hideSelf}
        setHideSelf={setHideSelf}
        onPip={pip}
        unread={panel === "chat" ? 0 : Math.max(0, room.chat.length - seenChat)}
      />

      {Object.entries(m.remotes).map(([id, r]) => (
        <AudioSink key={id} stream={r.cam} speakerId={media.speakerId} />
      ))}
      <SettingsDialog open={dialog === "settings"} onClose={() => setDialog(null)} media={media} hideSelf={hideSelf} setHideSelf={setHideSelf} />
      <LayoutDialog open={dialog === "layout"} onClose={() => setDialog(null)} view={view} setView={setView} />
      <ShortcutsDialog open={dialog === "shortcuts"} onClose={() => setDialog(null)} />
      <Modal
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        title={C.leaveTitle}
        description={C.leaveBody}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => (setConfirmLeave(false), m.leave())}>
              {C.leaveOnly}
            </Button>
            <Button variant="destructive" onClick={() => m.act({ type: "end" })} data-testid="end-for-all">
              {C.end}
            </Button>
          </div>
        }
      />
    </div>
  );
}
