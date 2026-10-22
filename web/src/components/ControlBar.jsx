import { useEffect, useState } from "react";
import {
  CircleDot,
  Info,
  Keyboard,
  LayoutGrid,
  MessageSquare,
  MessagesSquare,
  Maximize,
  Minimize,
  MonitorUp,
  MoreVertical,
  PhoneOff,
  PictureInPicture2,
  Settings,
  Shield,
  Smile,
  Split,
  Users,
  BarChart3,
  Hand,
  EyeOff,
  Eye,
} from "lucide-react";
import { Badge, Button, IconButton, Menu, Popover } from "@kasumi/ui";
import { CamToggle, MicToggle } from "@/components/MediaToggles.jsx";
import { COPY } from "@/copy.js";
import { formatElapsed } from "@/lib/helpers.js";
import { REACTIONS } from "@shared/room.js";

const C = COPY.controls;

function Clock({ room }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const time = new Date(now).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <span className="hidden truncate text-sm text-fg-muted md:inline">
      {time} · {room.title} · <span title={COPY.info.started}>{formatElapsed(now - room.startedAt)}</span>
    </span>
  );
}

function PanelButton({ id, icon, label, panel, setPanel, count }) {
  return (
    <span className="relative">
      <IconButton icon={icon} label={label} variant="ghost" pressed={panel === id} onClick={() => setPanel(panel === id ? null : id)} data-testid={`panel-${id}`} />
      {count > 0 && (
        <Badge size="count" tone="accent" className="pointer-events-none absolute -right-1 -top-1">
          {count}
        </Badge>
      )}
    </span>
  );
}

export function ControlBar({ m, media, panel, setPanel, onLeave, onSettings, onShortcuts, onLayout, hideSelf, setHideSelf, onPip, stageRef, unread }) {
  const { room, me } = m;
  const isMod = me.role !== "guest";
  const isHost = me.role === "host";
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const handUp = !!me.hand;
  const canShare = room.settings.screenShare === "all" || isMod;

  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const more = [
    { label: COPY.layout.title, icon: LayoutGrid, onSelect: onLayout },
    { label: fullscreen ? C.exitFullscreen : C.fullscreen, icon: fullscreen ? Minimize : Maximize, onSelect: () => (fullscreen ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) },
    ...(document.pictureInPictureEnabled ? [{ label: C.pip, icon: PictureInPicture2, onSelect: onPip }] : []),
    { label: hideSelf ? C.showSelf : C.hideSelf, icon: hideSelf ? Eye : EyeOff, onSelect: () => setHideSelf(!hideSelf) },
    ...(isHost ? [{ label: m.recording ? C.stopRecord : C.record, icon: CircleDot, onSelect: () => m.toggleRecording(stageRef.current) }] : []),
    { label: C.settings, icon: Settings, onSelect: onSettings },
    { label: C.shortcuts, icon: Keyboard, onSelect: onShortcuts },
  ];

  return (
    <footer className="flex flex-wrap items-center justify-center gap-2 px-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] pt-2 sm:px-5 md:grid md:grid-cols-[1fr_auto_1fr]">
      <Clock room={room} />
      <div className="flex max-w-full items-center gap-2 overflow-x-auto p-1">
        <MicToggle media={media} />
        <CamToggle media={media} />
        {canShare && (
          <IconButton size="lg" icon={MonitorUp} label={m.sharing ? C.stopShare : C.share} variant="secondary" pressed={m.sharing} className="rounded-full" onClick={m.sharing ? m.stopShare : m.startShare} />
        )}
        <Popover
          label={C.react}
          trigger={<IconButton size="lg" icon={Smile} label={C.react} variant="secondary" className="rounded-full" />}
          panelClassName="p-2"
        >
          <div className="flex gap-1">
            {REACTIONS.map((emoji) => (
              <Button key={emoji} variant="ghost" size="sm" aria-label={emoji} onClick={() => m.act({ type: "react", emoji })} className="text-xl">
                {emoji}
              </Button>
            ))}
          </div>
        </Popover>
        <IconButton size="lg" icon={Hand} label={handUp ? C.lowerHand : C.hand} variant="secondary" pressed={handUp} className="rounded-full" onClick={() => m.act({ type: "hand", up: !handUp })} data-testid="hand-toggle" />
        <Menu label={C.more} align="end" trigger={<IconButton size="lg" icon={MoreVertical} label={C.more} variant="secondary" className="rounded-full" />} items={more} />
        <Button size="lg" variant="destructive" className="rounded-full px-6" aria-label={C.leave} title={C.leave} onClick={onLeave} data-testid="leave">
          <PhoneOff className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex items-center justify-end gap-1">
        <PanelButton id="info" icon={Info} label={C.info} panel={panel} setPanel={setPanel} />
        <PanelButton id="people" icon={Users} label={C.people} panel={panel} setPanel={setPanel} count={isMod ? room.waiting.length : 0} />
        <PanelButton id="chat" icon={MessageSquare} label={C.chat} panel={panel} setPanel={setPanel} count={unread} />
        <PanelButton id="polls" icon={BarChart3} label={C.polls} panel={panel} setPanel={setPanel} count={room.polls.filter((p) => p.open && p.myVote === null).length} />
        <PanelButton id="qa" icon={MessagesSquare} label={C.qa} panel={panel} setPanel={setPanel} />
        {(isMod || (room.breakouts.open && room.settings.selfSelectBreakout)) && <PanelButton id="breakouts" icon={Split} label={C.breakouts} panel={panel} setPanel={setPanel} />}
        {isMod && <PanelButton id="host" icon={Shield} label={C.host} panel={panel} setPanel={setPanel} />}
      </div>
    </footer>
  );
}
