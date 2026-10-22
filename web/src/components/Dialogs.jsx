import { useState } from "react";
import { Kbd, Modal, RadioGroup, SelectMenu, Switch, Tabs } from "@kasumi/ui";
import { DevicePickers } from "@/components/DevicePickers.jsx";
import { EffectsPicker } from "@/components/EffectsPicker.jsx";
import { StreamVideo } from "@/components/VideoTile.jsx";
import { COPY } from "@/copy.js";
import { CAPTION_LANGS, defaultCaptionLang } from "@/lib/captions.js";
import { prefs, savePrefs } from "@/lib/local.js";

const S = COPY.settings;

function CaptionLanguage() {
  const [lang, setLang] = useState(prefs().captionLang ?? defaultCaptionLang());
  return (
    <SelectMenu
      label={COPY.captions.language}
      options={CAPTION_LANGS.map((l) => ({ value: l, label: new Intl.DisplayNames([l], { type: "language" }).of(l) }))}
      value={lang}
      onChange={(v) => (setLang(v), savePrefs({ captionLang: v }))}
    />
  );
}

export function SettingsDialog({ open, onClose, media, hideSelf, setHideSelf, initialTab = "audio" }) {
  return (
    <Modal open={open} onClose={onClose} title={S.title} size="lg">
      <Tabs
        variant="underline"
        defaultValue={initialTab}
        tabs={[
          {
            id: "audio",
            label: S.audio,
            content: (
              <div className="flex flex-col gap-4 pt-4">
                <DevicePickers media={media} />
                <Switch label={S.noise} description={S.noiseHint} checked={media.noiseSuppression} onChange={media.setNoiseSuppression} />
                <CaptionLanguage />
              </div>
            ),
          },
          {
            id: "video",
            label: S.video,
            content: (
              <div className="flex flex-col gap-4 pt-4">
                <div className="aspect-video w-full overflow-hidden rounded-xl bg-surface-muted">{media.camOn && <StreamVideo stream={media.stream} mirror />}</div>
                <Switch label={S.hideSelf} checked={hideSelf} onChange={setHideSelf} />
              </div>
            ),
          },
          {
            id: "effects",
            label: S.effects,
            content: (
              <div className="flex flex-col gap-4 pt-4">
                <div className="aspect-video w-full overflow-hidden rounded-xl bg-surface-muted">{media.camOn && <StreamVideo stream={media.stream} mirror />}</div>
                <EffectsPicker media={media} />
              </div>
            ),
          },
        ]}
      />
    </Modal>
  );
}

export function LayoutDialog({ open, onClose, layout, setLayout }) {
  const L = COPY.layout;
  return (
    <Modal open={open} onClose={onClose} title={L.title} size="sm">
      <RadioGroup
        legend={L.title}
        name="layout"
        value={layout}
        onChange={(v) => (setLayout(v), onClose())}
        options={[
          { value: "gallery", label: L.gallery },
          { value: "speaker", label: L.speaker },
        ]}
      />
    </Modal>
  );
}

export function ShortcutsDialog({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title={COPY.shortcuts.title}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm">
        {COPY.shortcuts.items.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt>
              <Kbd>{keys}</Kbd>
            </dt>
            <dd className="text-fg">{what}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
