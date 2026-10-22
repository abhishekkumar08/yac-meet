import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { Alert, IconButton, Input, SelectMenu } from "@kasumi/ui";
import { COPY } from "@/copy.js";

const C = COPY.chat;

export function Chat({ m }) {
  const { room, me } = m;
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const end = useRef(null);
  const isMod = me.role !== "guest";
  const mode = room.settings.chat;
  const others = room.participants.filter((p) => p.id !== me.id && (isMod || mode !== "hosts" || p.role !== "guest"));
  const blocked = !isMod && mode === "off";
  const mustPickHost = !isMod && mode === "hosts";
  const recipient = mustPickHost && !others.some((p) => p.id === to) ? others[0]?.id ?? "" : to;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [room.chat.length]);

  const send = (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    m.act({ type: "chat", text, ...(recipient ? { to: recipient } : {}) });
    setText("");
  };

  const options = [...(mustPickHost ? [] : [{ value: "", label: C.everyone }]), ...others.map((p) => ({ value: p.id, label: p.name }))];

  return (
    <div className="flex h-full flex-col gap-3">
      <p className="rounded-lg bg-surface-muted p-3 text-xs text-fg-muted">{C.note}</p>
      <ol className="flex flex-1 flex-col gap-3 overflow-y-auto" aria-live="polite" data-testid="chat-list">
        {room.chat.length === 0 && <li className="text-sm text-fg-subtle">{C.empty}</li>}
        {room.chat.map((msg) => (
          <li key={msg.id} className="flex flex-col gap-0.5">
            <span className="flex items-baseline gap-2 text-xs">
              <span className="font-semibold text-fg">{msg.from === me.id ? COPY.stage.you : msg.fromName}</span>
              <time className="text-fg-subtle">{new Date(msg.ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>
            </span>
            {msg.to && <span className="text-xs text-warning-fg">{msg.from === me.id ? C.privateTo(msg.toName) : C.privateFrom(msg.fromName)}</span>}
            <p className="whitespace-pre-wrap break-words text-sm text-fg">{msg.text}</p>
          </li>
        ))}
        <li ref={end} aria-hidden="true" />
      </ol>
      {blocked ? (
        <Alert tone="neutral">{C.off}</Alert>
      ) : (
        <form onSubmit={send} className="flex flex-col gap-2">
          {mustPickHost && <p className="text-xs text-fg-muted">{C.hostsOnly}</p>}
          {options.length > 1 && <SelectMenu size="sm" aria-label={C.to} options={options} value={recipient} onChange={setTo} />}
          <div className="flex gap-2">
            <Input aria-label={C.placeholder} placeholder={C.placeholder} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} containerClassName="flex-1" data-testid="chat-input" />
            <IconButton type="submit" icon={Send} label={C.send} disabled={!text.trim() || (mustPickHost && !recipient)} />
          </div>
        </form>
      )}
    </div>
  );
}
