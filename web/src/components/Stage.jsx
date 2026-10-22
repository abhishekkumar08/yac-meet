import { useLayoutEffect, useRef, useState } from "react";
import { MoreVertical, Pin, PinOff, Star, StarOff } from "lucide-react";
import { Button, IconButton, Menu } from "@kasumi/ui";
import { VideoTile } from "@/components/VideoTile.jsx";
import { Whiteboard } from "@/components/Whiteboard.jsx";
import { COPY } from "@/copy.js";
import { gridFor } from "@/lib/helpers.js";
import { isMod } from "@shared/room.js";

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

function Focused({ main, rest }) {
  return (
    <div className="flex h-full flex-col gap-2 lg:flex-row">
      <div className="min-h-0 flex-1">{main}</div>
      <div className="flex gap-2 overflow-auto lg:h-full lg:w-60 lg:flex-col">
        {rest.map((t) => (
          <div key={t.key} className="aspect-video w-48 shrink-0 lg:w-full">
            {t.node}
          </div>
        ))}
      </div>
    </div>
  );
}

/* Spotlight (host) > my pin > speaker mode's active speaker; null = gallery. */
function focusOf({ room, people, me, pinned, layout, active }) {
  if (room.spotlight) return room.spotlight;
  if (pinned) return pinned;
  if (layout !== "speaker") return null;
  if (active && people.some((p) => p.id === active)) return active;
  return people.find((p) => p.id !== me.id)?.id ?? null;
}

/* Someone presenting wins over every other layout. */
export function Stage({ m, media, layout, pinned, setPinned, hideSelf, mainVideoRef }) {
  const { room, me, remotes, speaking } = m;
  const people = room.participants.filter((p) => p.breakout === me.breakout);
  const mod = isMod(me);
  const streamOf = (p) => (p.id === me.id ? media.stream : remotes[p.id]?.cam);

  const tileFor = (p, extra = {}) => {
    const self = p.id === me.id;
    const menuItems = [
      { label: pinned === p.id ? S.unpin : S.pin, icon: pinned === p.id ? PinOff : Pin, onSelect: () => setPinned(pinned === p.id ? null : p.id) },
      ...(mod ? [{ label: room.spotlight === p.id ? S.removeSpotlight : S.spotlight, icon: room.spotlight === p.id ? StarOff : Star, onSelect: () => m.act({ type: "spotlight", id: room.spotlight === p.id ? null : p.id }) }] : []),
    ];
    return {
      key: `cam-${p.id}`,
      node: (
        <VideoTile
          person={p}
          stream={streamOf(p)}
          isSelf={self}
          videoOn={self ? media.camOn : p.video}
          speaking={speaking.ids.includes(p.id) && (self ? media.micOn : p.audio)}
          pinned={pinned === p.id || room.spotlight === p.id}
          menu={<Menu label={`${p.name}`} trigger={<IconButton icon={MoreVertical} label={COPY.controls.more} size="sm" variant="secondary" />} items={menuItems} />}
          {...extra}
        />
      ),
    };
  };

  if (m.boardOpen) return <Focused main={<Whiteboard m={m} />} rest={people.filter((p) => !(hideSelf && p.id === me.id && people.length > 1)).map((p) => tileFor(p))} />;

  const presenter = people.find((p) => p.screen);
  const visible = people.filter((p) => !(hideSelf && p.id === me.id && people.length > 1));

  if (presenter) {
    const screenStream = presenter.id === me.id ? null : remotes[presenter.id]?.screen;
    return (
      <Focused
        main={
          presenter.id === me.id ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 rounded-xl bg-surface-muted text-center" data-testid="screen-tile">
              <p className="text-lg text-fg">{S.youPresenting}</p>
              <Button variant="outline" onClick={m.stopShare}>
                {S.stopPresenting}
              </Button>
            </div>
          ) : (
            <VideoTile person={presenter} stream={screenStream} kind="screen" videoRef={mainVideoRef} />
          )
        }
        rest={visible.map((p) => tileFor(p))}
      />
    );
  }

  const focusId = focusOf({ room, people, me, pinned, layout, active: speaking.active });
  const focus = focusId && people.find((p) => p.id === focusId);
  if (focus && people.length > 1) {
    return <Focused main={tileFor(focus, { videoRef: mainVideoRef }).node} rest={visible.filter((p) => p.id !== focus.id).map((p) => tileFor(p))} />;
  }

  return <Grid tiles={visible.map((p) => tileFor(p))} />;
}
