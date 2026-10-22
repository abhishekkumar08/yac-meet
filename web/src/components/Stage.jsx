import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minimize2, MoreVertical, Pin, PinOff, Star, StarOff, Users } from "lucide-react";
import { Button, IconButton, Menu } from "@kasumi/ui";
import { VideoTile } from "@/components/VideoTile.jsx";
import { Whiteboard } from "@/components/Whiteboard.jsx";
import { COPY } from "@/copy.js";
import { arrangeGallery, gridFor } from "@/lib/helpers.js";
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
  if (!rest.length) return <div className="h-full">{main}</div>;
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

/* Two people: the other fills the stage, you float in a corner you can drag or shrink. */
function OneOnOne({ main, self }) {
  const [small, setSmall] = useState(false);
  const [pos, setPos] = useState({ right: 16, bottom: 16 });
  const drag = useRef(null);
  const down = (e) => {
    if (e.target.closest("button")) return;
    drag.current = { x: e.clientX, y: e.clientY, ...pos };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    setPos({ right: Math.max(8, d.right - (e.clientX - d.x)), bottom: Math.max(8, d.bottom - (e.clientY - d.y)) });
  };
  return (
    <div className="relative h-full">
      {main}
      <div
        className="absolute z-10 overflow-hidden rounded-xl shadow-overlay"
        style={{ ...pos, width: small ? 120 : 240, aspectRatio: "16 / 9", touchAction: "none" }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        data-testid="self-float"
      >
        {self}
        <IconButton icon={Minimize2} label={small ? S.growSelf : S.shrinkSelf} size="xs" variant="secondary" className="absolute left-1 top-1" onClick={() => setSmall((v) => !v)} />
      </div>
    </div>
  );
}

function OthersTile({ count }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-xl bg-surface-muted text-fg-muted">
      <Users className="h-8 w-8" aria-hidden="true" />
      <span>{S.others(count)}</span>
    </div>
  );
}

/*
 * Layout priority: whiteboard > someone presenting > spotlight (host) >
 * my pin > the chosen layout (auto, tiled, spotlight, sidebar).
 */
export function Stage({ m, media, view, pinned, setPinned, hideSelf, mainVideoRef }) {
  const { room, me, remotes, speaking } = m;
  const [page, setPage] = useState(0);
  const lastSpoke = useRef({});
  const now = Date.now();
  for (const id of speaking.ids) lastSpoke.current[id] = now;

  const people = room.participants.filter((p) => p.breakout === me.breakout);
  const mod = isMod(me);
  const streamOf = (p) => (p.id === me.id ? media.stream : remotes[p.id]?.cam);
  const visible = people.filter((p) => !(hideSelf && p.id === me.id && people.length > 1));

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
          menu={<Menu label={`${p.name}`} trigger={<IconButton icon={MoreVertical} label={`${COPY.controls.more}: ${p.name}`} size="sm" variant="secondary" />} items={menuItems} />}
          {...extra}
        />
      ),
    };
  };
  const strip = (except) => visible.filter((p) => p.id !== except).map((p) => tileFor(p));

  if (m.boardOpen) return <Focused main={<Whiteboard m={m} />} rest={strip()} />;

  const presenter = people.find((p) => p.screen);
  if (presenter) {
    const main =
      presenter.id === me.id ? (
        <div className="flex h-full flex-col items-center justify-center gap-4 rounded-xl bg-surface-muted text-center" data-testid="screen-tile">
          <p className="text-lg text-fg">{S.youPresenting}</p>
          <Button variant="outline" onClick={m.stopShare}>
            {S.stopPresenting}
          </Button>
        </div>
      ) : (
        <VideoTile person={presenter} stream={remotes[presenter.id]?.screen} kind="screen" videoRef={mainVideoRef} />
      );
    return <Focused main={main} rest={view.mode === "spotlight" ? [] : strip()} />;
  }

  const fixed = room.spotlight ?? pinned;
  const active = speaking.active && people.some((p) => p.id === speaking.active && p.id !== me.id) ? speaking.active : people.find((p) => p.id !== me.id)?.id;
  const focusId = fixed ?? (view.mode === "spotlight" || view.mode === "sidebar" ? active : null);
  const focus = focusId && people.find((p) => p.id === focusId);
  if (focus && people.length > 1) {
    return <Focused main={tileFor(focus, { videoRef: mainVideoRef }).node} rest={view.mode === "spotlight" ? [] : strip(focus.id)} />;
  }

  const other = people.find((p) => p.id !== me.id);
  if (view.mode === "auto" && people.length === 2 && !hideSelf) {
    return <OneOnOne main={tileFor(other, { videoRef: mainVideoRef }).node} self={tileFor(me).node} />;
  }

  const gallery = arrangeGallery(visible, { meId: me.id, lastSpoke: lastSpoke.current, maxTiles: view.maxTiles, hideNoVideo: view.hideNoVideo, page });
  const tiles = gallery.ids.map((id) => tileFor(people.find((p) => p.id === id)));
  if (gallery.others && gallery.page === gallery.pages - 1) tiles.push({ key: "others", node: <OthersTile count={gallery.others} /> });

  return (
    <div className="relative h-full">
      <Grid tiles={tiles} />
      {gallery.pages > 1 && (
        <>
          <IconButton icon={ChevronLeft} label={S.prevPage} variant="secondary" className="absolute left-1 top-1/2 -translate-y-1/2 rounded-full" disabled={gallery.page === 0} onClick={() => setPage(gallery.page - 1)} />
          <IconButton icon={ChevronRight} label={S.nextPage} variant="secondary" className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full" disabled={gallery.page === gallery.pages - 1} onClick={() => setPage(gallery.page + 1)} />
          <span className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-surface-inverse/70 px-2 text-xs text-fg-inverse">{S.pageOf(gallery.page + 1, gallery.pages)}</span>
        </>
      )}
    </div>
  );
}
