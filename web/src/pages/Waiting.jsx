import { Button, Spinner } from "@kasumi/ui";
import { StreamVideo } from "@/components/VideoTile.jsx";
import { COPY } from "@/copy.js";

const W = COPY.waiting;

export function Waiting({ media, onCancel }) {
  return (
    <div className="dark flex min-h-full flex-col items-center justify-center gap-6 bg-canvas px-4 text-center">
      <div className="aspect-video w-full max-w-md overflow-hidden rounded-2xl bg-surface-muted">{media.camOn && <StreamVideo stream={media.stream} mirror />}</div>
      <div className="flex items-center gap-3">
        <Spinner />
        <h1 className="text-2xl font-semibold text-fg" data-testid="waiting-title">
          {W.title}
        </h1>
      </div>
      <p className="text-fg-muted">{W.body}</p>
      <Button variant="outline" onClick={onCancel}>
        {W.cancel}
      </Button>
    </div>
  );
}
