import { Mic, MicOff, Video, VideoOff } from "lucide-react";
import { IconButton } from "@kasumi/ui";
import { COPY } from "@/copy.js";

const C = COPY.controls;

export function MicToggle({ media, size = "lg" }) {
  return (
    <IconButton
      size={size}
      icon={media.micOn ? Mic : MicOff}
      label={media.micOn ? C.micOn : C.micOff}
      variant={media.micOn ? "secondary" : "destructive"}
      className="rounded-full"
      onClick={() => media.setMicOn(!media.micOn)}
      disabled={!media.audioTrack && !media.micOn && !!media.errors.mic}
      data-testid="mic-toggle"
      data-state={media.micOn ? "on" : "off"}
    />
  );
}

export function CamToggle({ media, size = "lg" }) {
  return (
    <IconButton
      size={size}
      icon={media.camWanted ? Video : VideoOff}
      label={media.camWanted ? C.camOn : C.camOff}
      variant={media.camWanted ? "secondary" : "destructive"}
      className="rounded-full"
      onClick={() => media.setCamOn(!media.camWanted)}
      data-testid="cam-toggle"
      data-state={media.camWanted ? "on" : "off"}
    />
  );
}
