import { useEffect, useState } from "react";
import { Download, Film, Play, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, List, ListRow, Modal, useNotifications } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { api, recordingUrl } from "@/lib/api.js";
import { formatElapsed } from "@/lib/helpers.js";

const R = COPY.recordings;

export function Recordings() {
  const { confirmAction } = useNotifications();
  const [list, setList] = useState([]);
  const [playing, setPlaying] = useState(null);

  const load = () => api.recordings().then(setList, () => setList([]));
  useEffect(() => {
    load();
  }, []);

  const remove = async (rec) => {
    if (!(await confirmAction({ title: R.remove, description: R.removeConfirm, confirmText: R.remove, variant: "error" }))) return;
    await api.deleteRecording(rec.id).catch(() => {});
    load();
  };

  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-fg-subtle">{R.title}</h2>
      {list.length ? (
        <Card padding="none">
          <List>
            {list.map((rec) => (
              <ListRow
                key={rec.id}
                stackOnPhone
                data-testid="recording-row"
                leading={<Film className="h-5 w-5 text-fg-muted" aria-hidden="true" />}
                title={rec.title}
                description={`${new Date(rec.startedAt).toLocaleString()}${rec.durationMs ? ` · ${formatElapsed(rec.durationMs)}` : ""}`}
                trailing={
                  <div className="flex items-center gap-1">
                    {!rec.done && <Badge tone="warning">{R.inProgress}</Badge>}
                    <IconButton icon={Play} label={R.play} variant="ghost" size="sm" onClick={() => setPlaying(rec)} disabled={!rec.size} />
                    {rec.size > 0 && (
                      <Button as="a" href={recordingUrl(rec.id, true)} variant="ghost" size="sm" aria-label={R.download} title={R.download}>
                        <Download className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                    <IconButton icon={Trash2} label={R.remove} variant="ghost" size="sm" onClick={() => remove(rec)} />
                  </div>
                }
              />
            ))}
          </List>
        </Card>
      ) : (
        <EmptyState size="sm" icon={Film} title={R.empty} />
      )}
      <Modal open={!!playing} onClose={() => setPlaying(null)} title={playing?.title} description={R.kept} size="xl">
        {playing && <video src={recordingUrl(playing.id)} controls autoPlay className="w-full rounded-lg bg-surface-inverse" data-testid="recording-player" />}
      </Modal>
    </div>
  );
}
