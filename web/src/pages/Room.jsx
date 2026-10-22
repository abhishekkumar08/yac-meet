import { useEffect, useState } from "react";
import { LoadingState } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { api } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";
import { remember, savedName } from "@/lib/local.js";
import { useLocalMedia } from "@/lib/useLocalMedia.js";
import { useMeeting } from "@/lib/useMeeting.js";
import { Gone } from "@/pages/Gone.jsx";
import { Lobby } from "@/pages/Lobby.jsx";
import { Meeting } from "@/pages/Meeting.jsx";
import { Waiting } from "@/pages/Waiting.jsx";

export function Room({ code }) {
  const [attempt, setAttempt] = useState(0);
  const [gone, setGone] = useState(false);
  const [missing, setMissing] = useState(!code);
  const media = useLocalMedia({ active: !gone && !missing });
  const [meeting, setMeeting] = useState(null);
  const { user } = useAuth();
  const [name, setName] = useState(savedName());
  const m = useMeeting({ code, name, media, enabled: attempt > 0, signedIn: !!user });

  useEffect(() => {
    setGone(attempt > 0 && m.phase === "gone");
  }, [attempt, m.phase]);

  useEffect(() => {
    if (!code || attempt > 0) return undefined;
    let live = true;
    const load = () =>
      api.getMeeting(code)
        .then((info) => live && setMeeting(info))
        .catch((err) => live && err.status === 404 && setMissing(true));
    load();
    const timer = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [code, attempt]);

  useEffect(() => {
    if (meeting) document.title = `${meeting.title} · yac meet`;
  }, [meeting]);

  if (missing) return <Gone reason="not_found" />;
  if (attempt > 0 && m.phase === "gone") {
    const canRejoin = ["left", "replaced", "full", "locked"].includes(m.goneReason);
    return <Gone reason={m.goneReason} onRejoin={canRejoin ? () => setAttempt(0) : null} />;
  }
  if (attempt === 0) {
    return (
      <Lobby
        media={media}
        meeting={meeting}
        isHost={!!meeting?.owned}
        name={name || user?.name || ""}
        onJoin={(n) => {
          setName(n);
          remember({ code, title: meeting?.title, startsAt: meeting?.startsAt });
          setAttempt((a) => a + 1);
        }}
      />
    );
  }
  if (m.phase === "waiting") return <Waiting media={media} onCancel={() => (m.leave(), setAttempt(0))} />;
  if (m.phase === "in" && m.room) return <Meeting m={m} media={media} />;
  return (
    <div className="dark flex min-h-full items-center justify-center bg-canvas">
      <LoadingState title={COPY.lobby.checking} />
    </div>
  );
}
