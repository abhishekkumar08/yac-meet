import { SelectMenu } from "@kasumi/ui";
import { COPY } from "@/copy.js";

const L = COPY.lobby;

export function DevicePickers({ media, size }) {
  const { devices } = media;
  const speakersSupported = "setSinkId" in HTMLMediaElement.prototype;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <SelectMenu size={size} label={L.mic} options={devices.mics} value={media.micId || devices.mics[0]?.value} onChange={media.setMicId} disabled={!devices.mics.length} />
      {speakersSupported && (
        <SelectMenu size={size} label={L.speaker} options={devices.speakers} value={media.speakerId || devices.speakers[0]?.value} onChange={media.setSpeakerId} disabled={!devices.speakers.length} />
      )}
      <SelectMenu size={size} label={L.camera} options={devices.cameras} value={media.camId || devices.cameras[0]?.value} onChange={media.setCamId} disabled={!devices.cameras.length} />
    </div>
  );
}
