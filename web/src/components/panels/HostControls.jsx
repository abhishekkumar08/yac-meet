import { RadioGroup, Switch } from "@kasumi/ui";
import { COPY } from "@/copy.js";

const H = COPY.hostPanel;

export function HostControls({ m }) {
  const { room } = m;
  const s = room.settings;
  const set = (patch) => m.act({ type: "settings", ...patch });
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-fg-muted">{H.lede}</p>
      <Switch label={H.waitingRoom} description={H.waitingRoomHint} checked={s.waitingRoom} onChange={(v) => set({ waitingRoom: v })} data-testid="toggle-waiting-room" />
      <Switch label={H.lock} description={H.lockHint} checked={room.locked} onChange={(v) => m.act({ type: "lock", on: v })} />
      <Switch label={H.unmute} checked={s.allowUnmute} onChange={(v) => set({ allowUnmute: v })} />
      <Switch label={H.rename} checked={s.allowRename} onChange={(v) => set({ allowRename: v })} />
      <Switch label={H.selfSelect} checked={s.selfSelectBreakout} onChange={(v) => set({ selfSelectBreakout: v })} />
      <RadioGroup
        legend={H.chat}
        name="chat-mode"
        value={s.chat}
        onChange={(v) => set({ chat: v })}
        options={[
          { value: "all", label: H.chatAll },
          { value: "hosts", label: H.chatHosts },
          { value: "off", label: H.chatOff },
        ]}
      />
      <RadioGroup
        legend={H.share}
        name="share-mode"
        value={s.screenShare}
        onChange={(v) => set({ screenShare: v })}
        options={[
          { value: "all", label: H.shareAll },
          { value: "hosts", label: H.shareHosts },
        ]}
      />
    </div>
  );
}
