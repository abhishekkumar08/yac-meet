import { useState } from "react";
import { Check, ThumbsUp } from "lucide-react";
import { Badge, Button, Card, Textarea } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { isMod } from "@shared/room.js";

const Q = COPY.qa;

export function QA({ m }) {
  const { room, me } = m;
  const [text, setText] = useState("");
  const mod = isMod(me);
  const sorted = [...room.questions].sort((a, b) => a.answered - b.answered || b.upvotes - a.upvotes || a.ts - b.ts);

  const ask = (e) => {
    e.preventDefault();
    m.act({ type: "qa.ask", text });
    setText("");
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={ask} className="flex flex-col gap-2">
        <Textarea label={Q.ask} placeholder={Q.placeholder} value={text} maxLength={500} rows={2} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="sm" disabled={!text.trim()} className="self-end">
          {Q.submit}
        </Button>
      </form>
      {sorted.length === 0 && <p className="text-sm text-fg-subtle">{Q.empty}</p>}
      {sorted.map((q) => (
        <Card key={q.id} padding="sm" className={q.answered ? "opacity-70" : undefined}>
          <div className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-xs text-fg-muted">
              {q.fromName}
              {q.answered && <Badge tone="success">{Q.answered}</Badge>}
            </span>
            <p className="text-sm text-fg">{q.text}</p>
            <div className="flex gap-2">
              <Button size="xs" variant={q.upvoted ? "secondary" : "ghost"} aria-pressed={q.upvoted} onClick={() => m.act({ type: "qa.upvote", qid: q.id })}>
                <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" /> {q.upvotes} <span className="sr-only">{Q.upvote}</span>
              </Button>
              {mod && (
                <Button size="xs" variant="ghost" onClick={() => m.act({ type: "qa.answer", qid: q.id })}>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" /> {q.answered ? Q.markOpen : Q.markAnswered}
                </Button>
              )}
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
