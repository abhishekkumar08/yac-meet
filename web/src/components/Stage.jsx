import { useLayoutEffect, useRef, useState } from "react";
import { MoreVertical, Pin, PinOff, Star, StarOff } from "lucide-react";
import { Button, IconButton, Menu } from "@kasumi/ui";
import { VideoTile } from "@/components/VideoTile.jsx";
import { COPY } from "@/copy.js";
import { gridFor } from "@/lib/helpers.js";

const S = COPY.stage;

function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 1280, h: 720 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function Grid({ tiles }) {
  const [ref, { w, h }] = useSize();
  const gap = 8;
  const { cols, rows } = gridFor(tiles.length, w, h);
  const tileW = Math.min((w - gap * (cols - 1)) / cols, ((h - gap * (rows - 1)) / rows) * (16 / 9));
  return (
    <div ref={ref} className="flex h-full w-full flex-wrap content-center items-center justify-center" style={{ gap }}>
      {tiles.map((t) => (
        <div key={t.key} style={{ width: tileW, height: tileW * (9 / 16) }}>
          {t.node}
        </div>
      ))}
    </div>
  );
}

function Filmstrip({ tiles }) {
  return (
    <div className="flex gap-2 overflow-auto lg:h-full lg:w-60 lg:flex-col">
      {tiles.map((t) => (
        <div key={t.key} className="aspect-video w-48 shrink-0 lg:w-full">
          {t.node}
        </div>
      ))}
    </div>
  );
}

/*
 * Layout priority: someone presenting > spotlight (host) > my pin >
 * speaker mode (active speaker) > gallery grid.
 */
export function Stage({ m, media, layout, pinned, setPinned, hideSelf, mainVideoRef }) {
  const { room, me, remotes, speaking } = m;
  const people = room.participants.filter((p) => p.breakout === me.breakout);
  const isMod = me.role !== "guest";
  const streamOf = (p) => (p.id === me.id ? media.stream : remotes[p.id]?.cam);

  const tileFor = (p, extra = {}) => {
    const self = p.id === me.id;
    const menuItems = [
      { label: pinned === p.id ? S.unpin : S.pin, icon: pinned === p.id ? PinOff : Pin, onSelect: () => setPinned(pinned === p.id ? null : p.id) },
      ...(isMod ? [{ label: room.spotlight === p.id ? S.removeSpotlight : S.spotlight, icon: room.spotlight === p.id ? StarOff : Star, onSelect: () => m.act({ type: "spotlight", id: room.spotlight === p.id ? null : p.id }) }] : []),
    ];
    return {
      key: `cam-${p.id}`,
      node: (
        <VideoTile
          person={p}
          stream={streamOf(p)}
          isSelf={self}
          videoOn={self ? media.camOn : p.video}
          speaking={(speaking.levels[p.id] ?? 0) > m.speakingThreshold && (self ? media.micOn : p.audio)}
          pinned={pinned === p.id || room.spotlight === p.id}
          menu={<Menu label={`${p.name}`} trigger={<IconButton icon={MoreVertical} label={COPY.controls.more} size="sm" variant="secondary" />} items={menuItems} />}
          {...extra}
        />
      ),
    };
  };

  const presenter = people.find((p) => p.screen);
  const focusId = presenter ? null : room.spotlight ?? pinned ?? (layout === "speaker" ? (speaking.active && people.some((p) => p.id === speaking.active) ? speaking.active : people.find((p) => p.id !== me.id)?.id) : null);
  const visible = people.filter((p) => !(hideSelf && p.id === me.id && people.length > 1));

  if (presenter) {
    const screenStream = presenter.id === me.id ? null : remotes[presenter.id]?.screen;
    return (
      <div className="flex h-full flex-col gap-2 lg:flex-row">
        <div className="min-h-0 flex-1">
          {presenter.id === me.id ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 rounded-xl bg-surface-muted text-center" data-testid="screen-tile">
              <p className="text-lg text-fg">{S.youPresenting}</p>
              <Button variant="outline" onClick={m.stopShare}>
                {S.stopPresenting}
              </Button>
            </div>
          ) : (
            <VideoTile person={presenter} stream={screenStream} kind="screen" videoRef={mainVideoRef} />
          )}
        </div>
        <Filmstrip tiles={visible.map((p) => tileFor(p))} />
      </div>
    );
  }

  const focus = focusId && people.find((p) => p.id === focusId);
  if (focus && people.length > 1) {
    return (
      <div className="flex h-full flex-col gap-2 lg:flex-row">
        <div className="min-h-0 flex-1">{tileFor(focus, { videoRef: mainVideoRef }).node}</div>
        <Filmstrip tiles={visible.filter((p) => p.id !== focus.id).map((p) => tileFor(p))} />
      </div>
    );
  }

  return <Grid tiles={visible.map((p) => tileFor(p))} />;
}
