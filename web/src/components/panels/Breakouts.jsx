import { useState } from "react";
import { Send, Shuffle } from "lucide-react";
import { Button, Card, IconButton, Input, NumberStepper, SelectMenu } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { isMod } from "@shared/room.js";

const B = COPY.breakouts;

export function Breakouts({ m }) {
  const { room, me } = m;
  const mod = isMod(me);
  const { rooms, open, closesAt } = room.breakouts;
  const [count, setCount] = useState(Math.max(2, Math.min(20, Math.ceil(room.participants.length / 3))));
  const [message, setMessage] = useState("");
  const roomName = (id) => rooms.find((r) => r.id === id)?.name ?? B.main;
  const options = [{ value: "", label: B.unassigned }, ...rooms.map((r) => ({ value: r.id, label: r.name }))];

  if (!mod) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{open ? B.pick : B.notOpen}</p>
        {open &&
          [{ id: null, name: B.main }, ...rooms].map((r) => (
            <Button key={r.id ?? "main"} variant={me.breakout === r.id ? "secondary" : "outline"} onClick={() => m.act({ type: "breakout.join", roomId: r.id })}>
              {r.name}
            </Button>
          ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">{B.lede}</p>
      {!open && (
        <div className="flex items-end gap-2">
          <NumberStepper label={B.count} value={count} min={1} max={20} onChange={setCount} />
          <Button variant={rooms.length ? "outline" : "primary"} onClick={() => m.act({ type: "breakout.create", count })}>
            {rooms.length ? B.recreate : B.create}
          </Button>
        </div>
      )}

      {rooms.length > 0 && (
        <>
          {!open && (
            <Button variant="ghost" size="sm" onClick={() => m.act({ type: "breakout.auto" })}>
              <Shuffle className="h-4 w-4" aria-hidden="true" /> {B.auto}
            </Button>
          )}
          <div className="flex flex-col gap-2">
            {room.participants
              .filter((p) => p.role === "guest")
              .map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate text-fg">{p.name}</span>
                  {open ? (
                    <span className="text-fg-muted">{roomName(p.breakout)}</span>
                  ) : (
                    <SelectMenu size="sm" aria-label={`${B.assign}: ${p.name}`} options={options} value={p.assigned ?? ""} onChange={(v) => m.act({ type: "breakout.assign", id: p.id, roomId: v || null })} />
                  )}
                </div>
              ))}
          </div>
          {open ? (
            <>
              <Card padding="sm">
                <div className="flex flex-col gap-2">
                  {[{ id: null, name: B.main }, ...rooms].map((r) => (
                    <div key={r.id ?? "main"} className="flex items-center justify-between text-sm">
                      <span className="text-fg">
                        {r.name} · {room.participants.filter((p) => p.breakout === r.id).length}
                      </span>
                      <Button size="xs" variant={me.breakout === r.id ? "secondary" : "ghost"} onClick={() => m.act({ type: "breakout.join", roomId: r.id })}>
                        {B.join}
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  m.act({ type: "breakout.broadcast", text: message });
                  setMessage("");
                }}
              >
                <Input aria-label={B.broadcast} placeholder={B.broadcastPlaceholder} value={message} maxLength={300} onChange={(e) => setMessage(e.target.value)} containerClassName="flex-1" fieldSize="sm" />
                <IconButton type="submit" icon={Send} label={B.send} size="sm" disabled={!message.trim()} />
              </form>
              <Button variant="destructive" disabled={closesAt !== null} onClick={() => m.act({ type: "breakout.close" })}>
                {B.close}
              </Button>
            </>
          ) : (
            <Button onClick={() => m.act({ type: "breakout.open" })}>{B.open}</Button>
          )}
        </>
      )}
    </div>
  );
}
