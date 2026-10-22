import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyBackground, getCameraTrack, getMicTrack, listDevices, mediaErrorKey } from "@/lib/media.js";
import { prefs, savePrefs } from "@/lib/local.js";

/*
 * The camera track is stopped while the camera is off (light goes out).
 * The mic track stays open and is disabled while muted, so unmuting and
 * push-to-talk are instant. `active: false` releases both devices.
 */
export function useLocalMedia({ active = true } = {}) {
  const initial = useRef(prefs()).current;
  const [camOn, setCamOnState] = useState(initial.camOn ?? true);
  const [micOn, setMicOnState] = useState(initial.micOn ?? true);
  const [camId, setCamId] = useState(initial.camId ?? "");
  const [micId, setMicId] = useState(initial.micId ?? "");
  const [speakerId, setSpeakerId] = useState(initial.speakerId ?? "");
  const [noiseSuppression, setNoiseSuppression] = useState(initial.noiseSuppression ?? true);
  const [effect, setEffect] = useState(initial.effect?.type === "blur" ? initial.effect : { type: "none" });
  const [devices, setDevices] = useState({ cameras: [], mics: [], speakers: [] });
  const [rawCam, setRawCam] = useState(null);
  const [videoTrack, setVideoTrack] = useState(null);
  const [audioTrack, setAudioTrack] = useState(null);
  const [errors, setErrors] = useState({});
  const [effectState, setEffectState] = useState("idle");

  const secure = window.isSecureContext && !!navigator.mediaDevices;
  const live = secure && active;

  const refreshDevices = useCallback(() => {
    if (secure) listDevices().then(setDevices).catch(() => {});
  }, [secure]);

  useEffect(() => {
    if (!secure) return undefined;
    navigator.mediaDevices.addEventListener("devicechange", refreshDevices);
    return () => navigator.mediaDevices.removeEventListener("devicechange", refreshDevices);
  }, [secure, refreshDevices]);

  useEffect(() => {
    if (!live || !camOn) {
      setRawCam(null);
      return undefined;
    }
    let track = null;
    let cancelled = false;
    getCameraTrack(camId || undefined)
      .then((t) => {
        if (cancelled) return t.stop();
        track = t;
        setRawCam(t);
        setErrors((e) => ({ ...e, cam: null }));
        refreshDevices();
      })
      .catch((err) => {
        if (cancelled) return;
        setErrors((e) => ({ ...e, cam: mediaErrorKey(err) }));
        setCamOnState(false);
      });
    return () => {
      cancelled = true;
      track?.stop();
    };
  }, [live, camOn, camId, refreshDevices]);

  useEffect(() => {
    if (!rawCam || effect.type === "none") {
      setVideoTrack(rawCam);
      setEffectState("idle");
      return undefined;
    }
    let fx = null;
    let cancelled = false;
    setEffectState("loading");
    applyBackground(rawCam, effect)
      .then((f) => {
        if (cancelled) return f.stop();
        fx = f;
        setVideoTrack(f.track);
        setEffectState("on");
      })
      .catch(() => {
        if (cancelled) return;
        setVideoTrack(rawCam);
        setEffectState("failed");
      });
    return () => {
      cancelled = true;
      fx?.stop();
    };
  }, [rawCam, effect]);

  useEffect(() => {
    if (!live) return undefined;
    let track = null;
    let cancelled = false;
    getMicTrack(micId || undefined, { noiseSuppression })
      .then((t) => {
        if (cancelled) return t.stop();
        track = t;
        setAudioTrack(t);
        setErrors((e) => ({ ...e, mic: null }));
        refreshDevices();
      })
      .catch((err) => {
        if (cancelled) return;
        setErrors((e) => ({ ...e, mic: mediaErrorKey(err) }));
        setMicOnState(false);
      });
    return () => {
      cancelled = true;
      track?.stop();
      setAudioTrack(null);
    };
  }, [live, micId, noiseSuppression, refreshDevices]);

  useEffect(() => {
    if (audioTrack) audioTrack.enabled = micOn;
  }, [audioTrack, micOn]);

  const stream = useMemo(() => new MediaStream([videoTrack, audioTrack].filter(Boolean)), [videoTrack, audioTrack]);

  const persist = (patch) => savePrefs(patch);
  return {
    secure,
    camOn: camOn && !!rawCam,
    camWanted: camOn,
    micOn: micOn && !!audioTrack,
    devices,
    camId,
    micId,
    speakerId,
    noiseSuppression,
    effect,
    effectState,
    errors,
    videoTrack: camOn ? videoTrack : null,
    audioTrack,
    stream,
    setCamOn: (on) => (setCamOnState(on), persist({ camOn: on })),
    setMicOn: (on) => (setMicOnState(on), persist({ micOn: on })),
    setCamId: (id) => (setCamId(id), persist({ camId: id })),
    setMicId: (id) => (setMicId(id), persist({ micId: id })),
    setSpeakerId: (id) => (setSpeakerId(id), persist({ speakerId: id })),
    setNoiseSuppression: (on) => (setNoiseSuppression(on), persist({ noiseSuppression: on })),
    setEffect: (fx) => (setEffect(fx), persist({ effect: fx.type === "blur" ? fx : { type: "none" } })),
  };
}
