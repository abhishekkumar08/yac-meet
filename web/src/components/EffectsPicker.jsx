import { useMemo } from "react";
import { Alert, ChoiceGrid, Spinner } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { backgroundImages } from "@/lib/media.js";

const S = COPY.settings;

export function EffectsPicker({ media }) {
  const images = useMemo(backgroundImages, []);
  const value = media.effect.type === "image" ? media.effect.id : media.effect.type === "blur" ? `blur-${media.effect.strength}` : "none";
  const options = [
    { value: "none", label: S.none, display: "∅" },
    { value: "blur-6", label: S.blurSlight, display: "◌" },
    { value: "blur-14", label: S.blur, display: "◉" },
    ...images.map((img) => ({ value: img.id, label: img.label, display: <img src={img.src} alt="" className="h-full w-full rounded object-cover" /> })),
  ];
  const onChange = (v) => {
    if (v === "none") return media.setEffect({ type: "none" });
    if (v.startsWith("blur-")) return media.setEffect({ type: "blur", strength: Number(v.slice(5)) });
    const img = images.find((i) => i.id === v);
    media.setEffect({ type: "image", id: img.id, src: img.src });
  };
  return (
    <div className="flex flex-col gap-2">
      <ChoiceGrid label={S.images} options={options} value={value} onChange={onChange} />
      {media.effectState === "loading" && (
        <span className="inline-flex items-center gap-2 text-sm text-fg-muted">
          <Spinner size="sm" /> {S.effectsLoading}
        </span>
      )}
      {media.effectState === "failed" && <Alert tone="warning" variant="inline">{S.effectsFailed}</Alert>}
    </div>
  );
}
