import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { Alert, Avatar, BackLink, Button, Checkbox, IconButton, Input } from "@kasumi/ui";
import { Link } from "react-router-dom";
import { Logo } from "@/brand/Logo.jsx";
import { DevicePickers } from "@/components/DevicePickers.jsx";
import { EffectsPicker } from "@/components/EffectsPicker.jsx";
import { CamToggle, MicToggle } from "@/components/MediaToggles.jsx";
import { StreamVideo } from "@/components/VideoTile.jsx";
import { COPY } from "@/copy.js";
import { levelMeter } from "@/lib/audio.js";
import { saveName } from "@/lib/local.js";

const L = COPY.lobby;

function MicLevel({ stream, on }) {
  const bar = useRef(null);
  useEffect(() => {
    if (!on) return undefined;
    const meter = levelMeter(stream);
    let raf = 0;
    const loop = () => {
      if (bar.current) bar.current.style.transform = `scaleY(${Math.min(1, meter.level() * 6)})`;
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      meter.stop();
    };
  }, [stream, on]);
  return (
    <span className="flex h-8 w-2 items-end overflow-hidden rounded-full bg-surface-inverse/40" aria-hidden="true">
      <span ref={bar} className="ym-level block h-full w-full bg-success-emphasis" style={{ transform: "scaleY(0)" }} />
    </span>
  );
}

export function Lobby({ media, meeting, isHost, name, onJoin }) {
  const [value, setValue] = useState(name);
  const [rememberName, setRememberName] = useState(!!name);
  const [effects, setEffects] = useState(false);
  const errorKey = !media.secure ? "insecure" : media.errors.cam || media.errors.mic;

  const submit = (e) => {
    e.preventDefault();
    const clean = value.trim();
    if (!clean) return;
    saveName(rememberName ? clean : "");
    onJoin(clean);
  };

  return (
    <div className="flex min-h-full flex-col bg-canvas">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Logo />
        <BackLink as={Link} to="/">
          {L.back}
        </BackLink>
      </header>
      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-8 px-4 pb-10 sm:px-6 lg:grid-cols-[1.6fr_1fr]">
        <section className="flex flex-col gap-4">
          <div className="dark relative aspect-video w-full overflow-hidden rounded-2xl bg-canvas" data-testid="preview">
            {media.camOn ? (
              <StreamVideo stream={media.stream} mirror />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-fg-muted">
                <Avatar name={value || "?"} size="xl" />
                <span>{L.camOff}</span>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-3">
              <MicLevel stream={media.stream} on={media.micOn} />
              <MicToggle media={media} />
              <CamToggle media={media} />
              <IconButton size="lg" icon={Sparkles} label={L.effects} variant="secondary" className="rounded-full" pressed={effects} onClick={() => setEffects((v) => !v)} />
            </div>
          </div>
          {errorKey && <Alert tone="warning">{L.errors[errorKey]}</Alert>}
          {effects && <EffectsPicker media={media} />}
          <DevicePickers media={media} />
        </section>

        <section className="flex flex-col items-center gap-5 text-center">
          <h1 className="text-3xl font-semibold text-fg">{L.ready}</h1>
          <p className="text-fg-muted" data-testid="lobby-count">
            {meeting ? `${meeting.title} · ${L.inCall(meeting.count)}` : L.checking}
          </p>
          <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-3 text-left">
            <Input label={L.nameLabel} placeholder={L.namePlaceholder} value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} autoFocus={!name} />
            <Checkbox label={L.remember} checked={rememberName} onChange={(e) => setRememberName(e.target.checked)} />
            <Button type="submit" size="lg" disabled={!value.trim()} className="rounded-full">
              {isHost || !meeting?.waitingRoom ? L.join : L.ask}
            </Button>
          </form>
        </section>
      </main>
    </div>
  );
}
