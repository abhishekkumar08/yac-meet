import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Badge, Button, Card, IconButton, Input, Progress, RadioGroup } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { isMod } from "@shared/room.js";

const P = COPY.polls;

function NewPoll({ onLaunch }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const valid = question.trim() && options.filter((o) => o.trim()).length >= 2;
  const submit = (e) => {
    e.preventDefault();
    onLaunch({ question, options: options.filter((o) => o.trim()) });
    setQuestion("");
    setOptions(["", ""]);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-line p-3">
      <Input label={P.question} value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} />
      {options.map((o, i) => (
        <Input
          key={i}
          aria-label={P.option(i + 1)}
          placeholder={P.option(i + 1)}
          value={o}
          maxLength={120}
          onChange={(e) => setOptions((list) => list.map((x, j) => (j === i ? e.target.value : x)))}
          trailing={options.length > 2 ? <IconButton icon={X} label={COPY.home.remove} size="xs" variant="ghost" onClick={() => setOptions((list) => list.filter((_, j) => j !== i))} /> : null}
          fieldSize="sm"
        />
      ))}
      <div className="flex justify-between">
        <Button type="button" size="sm" variant="ghost" disabled={options.length >= 10} onClick={() => setOptions((l) => [...l, ""])}>
          <Plus className="h-4 w-4" aria-hidden="true" /> {P.addOption}
        </Button>
        <Button type="submit" size="sm" disabled={!valid}>
          {P.launch}
        </Button>
      </div>
    </form>
  );
}

export function Polls({ m }) {
  const { room, me } = m;
  const mod = isMod(me);
  return (
    <div className="flex flex-col gap-4">
      {mod && <NewPoll onLaunch={(p) => m.act({ type: "poll.create", ...p })} />}
      {room.polls.length === 0 && <p className="text-sm text-fg-subtle">{P.empty}</p>}
      {[...room.polls].reverse().map((poll) => (
        <Card key={poll.id} padding="sm">
          <div className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-semibold text-fg">{poll.question}</h3>
              {!poll.open && <Badge>{P.closed}</Badge>}
            </div>
            {poll.open && (
              <RadioGroup
                name={`poll-${poll.id}`}
                legend={P.vote}
                value={poll.myVote === null ? undefined : String(poll.myVote)}
                onChange={(v) => m.act({ type: "poll.vote", pollId: poll.id, option: Number(v) })}
                options={poll.options.map((o, i) => ({ value: String(i), label: o.text }))}
              />
            )}
            {(poll.myVote !== null || !poll.open || mod) && (
              <div className="flex flex-col gap-2">
                {poll.options.map((o, i) => (
                  <div key={i} className="flex flex-col gap-1 text-sm">
                    <span className="flex justify-between text-fg">
                      <span>{o.text}</span>
                      <span className="text-fg-muted">{P.votes(o.votes)}</span>
                    </span>
                    <Progress value={poll.total ? (o.votes / poll.total) * 100 : 0} aria-label={o.text} />
                  </div>
                ))}
              </div>
            )}
            {mod && poll.open && (
              <Button size="sm" variant="outline" onClick={() => m.act({ type: "poll.close", pollId: poll.id })}>
                {P.close}
              </Button>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}
