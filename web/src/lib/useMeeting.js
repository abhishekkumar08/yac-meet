import { useCallback, useEffect, useRef, useState } from "react";
import { useNotifications } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { levelMeter } from "@/lib/audio.js";
import { louder, wantedPeers } from "@/lib/helpers.js";
import { clientId } from "@/lib/local.js";
import { getScreenTrack } from "@/lib/media.js";
import { createMesh } from "@/lib/mesh.js";
import { startRecording } from "@/lib/recorder.js";
import { connectRoom } from "@/lib/socket.js";

const T = COPY.toast;
const SPEAKING = 0.04;

/*
 * Socket ─► room snapshot ─► mesh.sync(wanted peers)
 *        ─► signal ─► mesh.handleSignal
 *        ─► event  ─► toasts, reactions, media changes asked by a host
 * Local media tracks ─► mesh senders; mic/cam state ─► server (media action)
 */
export function useMeeting({ code, name, hostKey, media, enabled }) {
  const { notify } = useNotifications();
  const [phase, setPhase] = useState("connecting");
  const [goneReason, setGoneReason] = useState(null);
  const [status, setStatus] = useState("connecting");
  const [room, setRoom] = useState(null);
  const [myId, setMyId] = useState(null);
  const [remotes, setRemotes] = useState({});
  const [speaking, setSpeaking] = useState({ active: null, levels: {} });
  const [reactions, setReactions] = useState([]);
  const [sharing, setSharing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [peerStates, setPeerStates] = useState({});

  const socket = useRef(null);
  const mesh = useRef(null);
  const screenTrack = useRef(null);
  const recorder = useRef(null);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const roomRef = useRef(null);
  const knockNotified = useRef(new Set());

  const act = useCallback((action) => socket.current?.act(action), []);

  const stopShare = useCallback(() => {
    screenTrack.current?.stop();
    screenTrack.current = null;
    mesh.current?.setTrack("screen", null);
    setSharing(false);
    socket.current?.act({ type: "screen", streamId: null });
  }, []);

  const onEvent = useCallback(
    (e) => {
      const m = mediaRef.current;
      switch (e.kind) {
        case "reaction": {
          const id = `${e.from}-${performance.now()}`;
          setReactions((r) => [...r.slice(-20), { id, from: e.from, emoji: e.emoji, left: 10 + Math.random() * 30 }]);
          setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 4000);
          break;
        }
        case "muted":
          m.setMicOn(false);
          notify(T.muted(e.by), "info");
          break;
        case "askUnmute":
          notify(T.askUnmute(e.by), "info", { action: { label: T.unmute, onClick: () => mediaRef.current.setMicOn(true) } });
          break;
        case "videoStopped":
          m.setCamOn(false);
          notify(T.videoStopped(e.by), "info");
          break;
        case "knock":
          if (!knockNotified.current.has(e.id)) {
            knockNotified.current.add(e.id);
            notify(T.knock(e.name), "info", { action: { label: T.admit, onClick: () => socket.current?.act({ type: "admit", id: e.id }) } });
          }
          break;
        case "recording":
          notify(e.on ? T.recordingOn : T.recordingOff, e.on ? "warning" : "info");
          break;
        case "poll":
          notify(T.poll, "info");
          break;
        case "broadcast":
          notify(T.broadcast(e.from, e.text), "info");
          break;
        case "breakoutOpened":
          notify(T.breakoutOpened, "info");
          break;
        default:
      }
    },
    [notify],
  );

  const handlers = useRef(null);
  handlers.current = { onEvent, notify, stopShare };

  useEffect(() => {
    if (!enabled) return undefined;
    setPhase("connecting");
    setGoneReason(null);
    setRoom(null);
    const m = mediaRef.current;
    const say = (...a) => handlers.current.notify(...a);
    const handleEvent = (e) => handlers.current.onEvent(e);
    const endShare = () => handlers.current.stopShare();
    const ensureMesh = (id) => {
      if (mesh.current && mesh.current.myId === id) return;
      mesh.current?.close();
      setRemotes({});
      const created = createMesh({
        myId: id,
        signal: (to, data) => socket.current?.signal(to, data),
        onRemote: (peerId, streams) =>
          setRemotes((r) => {
            const next = { ...r };
            if (streams) next[peerId] = { ...streams, v: (r[peerId]?.v ?? 0) + 1 };
            else delete next[peerId];
            return next;
          }),
        onPeerState: (peerId, state) => setPeerStates((p) => ({ ...p, [peerId]: state })),
      });
      created.myId = id;
      created.setTrack("audio", mediaRef.current.audioTrack);
      created.setTrack("video", mediaRef.current.videoTrack);
      mesh.current = created;
    };

    socket.current = connectRoom({
      code,
      clientId: clientId(),
      name,
      hostKey,
      audio: m.micOn,
      video: m.camOn,
      onStatus: setStatus,
      onMessage: (msg) => {
        if (msg.t === "joined") {
          setMyId(msg.you);
          ensureMesh(msg.you);
          setPhase("in");
        } else if (msg.t === "waiting") {
          setMyId(msg.you);
          setPhase("waiting");
        } else if (msg.t === "state") {
          roomRef.current = msg.room;
          setRoom(msg.room);
          setPhase("in");
          ensureMesh(msg.room.you);
          mesh.current.sync(wantedPeers(msg.room));
          const me = msg.room.participants.find((p) => p.id === msg.room.you);
          if (me && !me.screen && screenTrack.current) endShare();
        } else if (msg.t === "signal") {
          mesh.current?.handleSignal(msg.from, msg.data);
        } else if (msg.t === "event") {
          if (msg.kind === "admitted") setPhase("in");
          else handleEvent(msg);
        } else if (msg.t === "kicked") {
          setGoneReason(msg.reason);
          setPhase("gone");
        } else if (msg.t === "error") {
          if (msg.action === "media") {
            mediaRef.current.setMicOn(false);
            say(T.noUnmute, "warning");
          } else if (msg.action) {
            if (msg.action === "screen") endShare();
            say(T.errors[msg.code] ?? T.errors.invalid, "error");
          } else {
            setGoneReason(msg.code);
            setPhase("gone");
          }
        }
      },
    });
    return () => {
      socket.current?.close();
      socket.current = null;
      mesh.current?.close();
      mesh.current = null;
      screenTrack.current?.stop();
      screenTrack.current = null;
    };
  }, [enabled, code, name, hostKey]);

  useEffect(() => {
    mesh.current?.setTrack("audio", media.audioTrack);
  }, [media.audioTrack, phase]);

  useEffect(() => {
    mesh.current?.setTrack("video", media.videoTrack);
  }, [media.videoTrack, phase]);

  const me = room?.participants.find((p) => p.id === room.you) ?? null;

  useEffect(() => {
    if (!me) return;
    if (me.audio !== media.micOn || me.video !== media.camOn) socket.current?.act({ type: "media", audio: media.micOn, video: media.camOn });
  }, [me, media.micOn, media.camOn]);

  useEffect(() => {
    if (phase !== "in") return undefined;
    const meters = new Map();
    const timer = setInterval(() => {
      const sources = { ...Object.fromEntries(Object.entries(remotes).map(([id, s]) => [id, s.cam])) };
      if (myId && mediaRef.current.micOn) sources[myId] = mediaRef.current.stream;
      for (const [id, stream] of Object.entries(sources)) {
        const key = `${id}:${stream.getAudioTracks()[0]?.id}`;
        if (!meters.has(key)) meters.set(key, levelMeter(stream));
      }
      const levels = {};
      for (const [key, meter] of meters) {
        const id = key.split(":")[0];
        if (!sources[id]) {
          meter.stop();
          meters.delete(key);
        } else levels[id] = meter.level();
      }
      setSpeaking((prev) => ({ active: louder(levels, prev.active), levels }));
    }, 250);
    return () => {
      clearInterval(timer);
      for (const meter of meters.values()) meter.stop();
    };
  }, [phase, remotes, myId]);

  const startShare = useCallback(async () => {
    try {
      const track = await getScreenTrack();
      screenTrack.current = track;
      track.onended = stopShare;
      mesh.current?.setTrack("screen", track);
      setSharing(true);
      socket.current?.act({ type: "screen", streamId: mesh.current?.screenStreamId ?? "screen" });
    } catch (err) {
      if (err?.name !== "NotAllowedError") notify(T.shareFailed, "error");
    }
  }, [notify, stopShare]);

  const toggleRecording = useCallback(
    async (root) => {
      if (recorder.current) {
        await recorder.current.stop();
        recorder.current = null;
        setRecording(false);
        socket.current?.act({ type: "record", on: false });
        notify(T.recordingSaved, "success");
        return;
      }
      const streams = [mediaRef.current.stream, ...Object.values(remotes).map((r) => r.cam)];
      recorder.current = startRecording({ root, audioStreams: streams, fileName: `yac-meet-${code}-${new Date().toISOString().slice(0, 16).replace(":", "")}.webm` });
      setRecording(true);
      socket.current?.act({ type: "record", on: true });
    },
    [code, notify, remotes],
  );

  useEffect(() => () => recorder.current?.stop(), []);

  const leave = useCallback(() => {
    socket.current?.leave();
    setGoneReason("left");
    setPhase("gone");
  }, []);

  return {
    phase,
    goneReason,
    status,
    room,
    me,
    myId,
    remotes,
    peerStates,
    speaking,
    speakingThreshold: SPEAKING,
    reactions,
    sharing,
    recording,
    act,
    startShare,
    stopShare,
    toggleRecording,
    leave,
  };
}
