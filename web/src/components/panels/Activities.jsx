import { BarChart3, CircleDot, MessagesSquare, PenLine, Split, Subtitles } from "lucide-react";
import { Card } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { isMod } from "@shared/room.js";

const A = COPY.activities;

export function Activities({ m, setPanel, onRecord }) {
  const { room, me } = m;
  const mod = isMod(me);
  const canShare = room.settings.screenShare === "all" || mod;
  const items = [
    canShare && !room.whiteboard.open && { key: "whiteboard", icon: PenLine, ...A.whiteboard, run: () => (m.act({ type: "wb.open" }), setPanel(null)) },
    (me.role === "host" || m.recording) && { key: "recording", icon: CircleDot, ...A.recording, run: () => (onRecord(), setPanel(null)) },
    { key: "captions", icon: Subtitles, ...A.captions, run: () => (m.toggleCaptions(), setPanel(null)) },
    (mod || (room.breakouts.open && room.settings.selfSelectBreakout)) && { key: "breakouts", icon: Split, ...A.breakouts, run: () => setPanel("breakouts") },
    { key: "polls", icon: BarChart3, ...A.polls, run: () => setPanel("polls") },
    { key: "qa", icon: MessagesSquare, ...A.qa, run: () => setPanel("qa") },
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-2">
      {items.map(({ key, icon: Icon, title, body, run }) => (
        <Card key={key} as="button" type="button" interactive padding="sm" onClick={run} className="w-full text-left" data-testid={`activity-${key}`}>
          <div className="flex items-start gap-3">
            <Icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
            <div>
              <p className="font-medium text-fg">{title}</p>
              <p className="text-sm text-fg-muted">{body}</p>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
