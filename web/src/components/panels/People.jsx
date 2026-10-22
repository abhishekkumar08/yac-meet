import { useState } from "react";
import { Crown, Hand, Mic, MicOff, MoreVertical, Pencil, Pin, Search, Shield, ShieldOff, Star, UserMinus, VideoOff, Volume2 } from "lucide-react";
import { Avatar, Badge, Button, IconButton, Input, List, ListRow, Menu, useNotifications } from "@kasumi/ui";
import { COPY } from "@/copy.js";

const P = COPY.people;
const S = COPY.stage;

export function People({ m, setPinned }) {
  const { room, me } = m;
  const { confirmAction, promptAction } = useNotifications();
  const [q, setQ] = useState("");
  const isMod = me.role !== "guest";
  const isHost = me.role === "host";
  const match = (p) => p.name.toLowerCase().includes(q.trim().toLowerCase());
  const hands = room.participants.filter((p) => p.hand).sort((a, b) => a.hand - b.hand);

  const actionsFor = (p) => {
    const self = p.id === me.id;
    const items = [{ label: P.pin, icon: Pin, onSelect: () => setPinned(p.id) }];
    if (self && room.settings.allowRename && !isMod) {
      items.push({ label: P.rename, icon: Pencil, onSelect: () => rename(p) });
    }
    if (!isMod) return items;
    items.push({ label: P.spotlight, icon: Star, onSelect: () => m.act({ type: "spotlight", id: p.id }) });
    items.push({ label: P.rename, icon: Pencil, onSelect: () => rename(p) });
    if (!self) {
      if (p.audio) items.push({ label: P.mute, icon: MicOff, onSelect: () => m.act({ type: "mute", id: p.id }) });
      else items.push({ label: P.askUnmute, icon: Volume2, onSelect: () => m.act({ type: "askUnmute", id: p.id }) });
      if (p.video) items.push({ label: P.stopVideo, icon: VideoOff, onSelect: () => m.act({ type: "stopVideo", id: p.id }) });
      if (p.hand) items.push({ label: P.lower, icon: Hand, onSelect: () => m.act({ type: "hand", up: false, id: p.id }) });
    }
    if (isHost && !self) {
      if (p.role === "guest") items.push({ label: P.makeCohost, icon: Shield, group: "role", onSelect: () => m.act({ type: "role", id: p.id, role: "cohost" }) });
      if (p.role === "cohost") items.push({ label: P.removeCohost, icon: ShieldOff, group: "role", onSelect: () => m.act({ type: "role", id: p.id, role: "guest" }) });
      items.push({ label: P.makeHost, icon: Crown, group: "role", onSelect: () => m.act({ type: "transferHost", id: p.id }) });
    }
    if (!self && p.role !== "host") {
      items.push({
        label: P.remove,
        icon: UserMinus,
        tone: "danger",
        group: "remove",
        onSelect: async () => {
          if (await confirmAction({ title: P.remove, description: P.removeConfirm(p.name), confirmText: P.remove, variant: "error" })) m.act({ type: "remove", id: p.id });
        },
      });
    }
    return items;
  };

  async function rename(p) {
    const name = await promptAction({ title: P.rename, description: P.renamePrompt, value: p.name, confirmText: P.rename });
    if (name?.trim()) m.act({ type: "rename", id: p.id, name: name.trim() });
  }

  const row = (p) => (
    <ListRow
      key={p.id}
      data-testid="person-row"
      leading={<Avatar name={p.name} size="sm" />}
      title={
        <span className="flex items-center gap-1.5">
          {p.name} {p.id === me.id && <span className="text-fg-subtle">{P.you}</span>}
        </span>
      }
      description={!p.connected ? P.disconnected : p.role === "host" ? S.host : p.role === "cohost" ? S.cohost : null}
      trailing={
        <span className="flex items-center gap-1">
          {p.hand && <Hand className="h-4 w-4 text-warning-fg" aria-label={COPY.controls.hand} />}
          {p.audio ? <Mic className="h-4 w-4 text-fg-muted" aria-hidden="true" /> : <MicOff className="h-4 w-4 text-fg-subtle" aria-label={S.muted} />}
          <Menu label={p.name} align="end" trigger={<IconButton icon={MoreVertical} label={`${COPY.controls.more}: ${p.name}`} variant="ghost" size="sm" />} items={actionsFor(p)} />
        </span>
      }
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {isMod && (
        <Button variant="outline" size="sm" onClick={() => m.act({ type: "muteAll" })}>
          <MicOff className="h-4 w-4" aria-hidden="true" /> {P.muteAll}
        </Button>
      )}
      <Input aria-label={P.search} placeholder={P.search} leading={<Search className="h-4 w-4" aria-hidden="true" />} value={q} onChange={(e) => setQ(e.target.value)} fieldSize="sm" />

      {isMod && room.waiting.length > 0 && (
        <section>
          <div className="mb-1 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">
              {P.waiting} <Badge size="count">{room.waiting.length}</Badge>
            </h3>
            {room.waiting.length > 1 && (
              <Button size="xs" variant="ghost" onClick={() => m.act({ type: "admit", id: "all" })}>
                {P.admitAll}
              </Button>
            )}
          </div>
          <List>
            {room.waiting.map((w) => (
              <ListRow
                key={w.id}
                data-testid="waiting-row"
                leading={<Avatar name={w.name} size="sm" />}
                title={w.name}
                trailing={
                  <span className="flex gap-1">
                    <Button size="xs" variant="ghost" onClick={() => m.act({ type: "deny", id: w.id })}>
                      {P.deny}
                    </Button>
                    <Button size="xs" onClick={() => m.act({ type: "admit", id: w.id })}>
                      {P.admit}
                    </Button>
                  </span>
                }
              />
            ))}
          </List>
        </section>
      )}

      {hands.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{P.hands}</h3>
          <List>{hands.filter(match).map(row)}</List>
        </section>
      )}

      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">
          {P.inCall} <Badge size="count">{room.participants.length}</Badge>
        </h3>
        <List>{room.participants.filter((p) => !p.hand && match(p)).map(row)}</List>
      </section>
    </div>
  );
}
