import { useEffect, useRef } from "react";
import { Hand, MicOff, Pin, WifiOff } from "lucide-react";
import { Avatar, cn } from "@kasumi/ui";
import { COPY } from "@/copy.js";

const S = COPY.stage;

export function StreamVideo({ stream, mirror, className, record = false, fit = "cover", videoRef }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream ?? null;
  }, [stream]);
  return (
    <video
      ref={(el) => {
        ref.current = el;
        if (videoRef) videoRef.current = el;
      }}
      autoPlay
      playsInline
      muted
      data-record={record ? "" : undefined}
      className={cn("h-full w-full", fit === "cover" ? "object-cover" : "object-contain", mirror && "ym-mirror", className)}
    />
  );
}

export function VideoTile({ person, stream, isSelf, videoOn, speaking, pinned, menu, kind = "cam", className, videoRef }) {
  const label = isSelf ? `${person.name} (${S.you})` : person.name;
  const showVideo = kind === "screen" || (videoOn && stream?.getVideoTracks().some((t) => t.readyState === "live"));
  return (
    <figure
      data-testid={kind === "screen" ? "screen-tile" : "tile"}
      data-person={person.id}
      className={cn(
        "group relative h-full w-full overflow-hidden rounded-xl bg-surface-muted transition-shadow",
        speaking && kind === "cam" && "ym-speaking",
        className,
      )}
    >
      {kind === "cam" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Avatar name={person.name} size="xl" />
        </div>
      )}
      {showVideo && (
        <StreamVideo stream={stream} mirror={isSelf && kind === "cam"} fit={kind === "screen" ? "contain" : "cover"} record videoRef={videoRef} className="absolute inset-0" />
      )}
      <figcaption className="absolute inset-x-2 bottom-2 flex items-center gap-1.5">
        <span className="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-inverse/70 px-2 py-1 text-xs font-medium text-fg-inverse">
          {kind === "cam" && !person.audio && <MicOff className="h-3.5 w-3.5 shrink-0" aria-label={S.muted} />}
          {!person.connected && <WifiOff className="h-3.5 w-3.5 shrink-0" aria-label={S.reconnecting} />}
          {pinned && <Pin className="h-3.5 w-3.5 shrink-0" aria-label={S.pin} />}
          <span className="truncate">{kind === "screen" ? S.presenting(person.name) : label}</span>
          {person.role !== "guest" && kind === "cam" && <span className="text-fg-inverse/70">· {person.role === "host" ? S.host : S.cohost}</span>}
        </span>
      </figcaption>
      {person.hand && kind === "cam" && (
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-warning-emphasis px-2 py-1 text-xs font-semibold text-fg-on-accent">
          <Hand className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      )}
      {menu && <div className="absolute right-2 top-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">{menu}</div>}
    </figure>
  );
}
