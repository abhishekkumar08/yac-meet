import { useCallback, useEffect, useRef, useState } from "react";
import { useNotifications } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { api } from "@/lib/api.js";
import { defaultCaptionLang, installSpeech, speechStatus, startTranscriber } from "@/lib/captions.js";
import { levelMeter } from "@/lib/audio.js";
import { downloadBlob, louder, wantedPeers } from "@/lib/helpers.js";
import { clientId, prefs } from "@/lib/local.js";
import { getScreenTrack } from "@/lib/media.js";
import { createSfuMedia } from "@/lib/sfu-client.js";
import { startRecording } from "@/lib/recorder.js";
import { connectRoom } from "@/lib/socket.js";

const T = COPY.toast;
const SPEAKING = 0.04;
const recordingName = (code) => `yac-meet-${code}-${new Date().toISOString().slice(0, 16).replace(":", "")}.webm`;

/*
 * Socket ─► room snapshot ─► rtc.sync(people still here)
 *        ─► sfu-event ─► rtc.handleEvent (new / closed producers, reset)
 *        ─► event  ─► toasts, reactions, media changes asked by a host
 * Local media tracks ─► media-server producers; mic/cam state ─► server (media action)
 */
export function useMeeting({ code, name, media, enabled, signedIn }) {
  const { notify } = useNotifications();
  const [phase, setPhase] = useState("connecting");
  const [goneReason, setGoneReason] = useState(null);
  const [status, setStatus] = useState("connecting");
  const [room, setRoom] = useState(null);
  const [remotes, setRemotes] = useState({});
  const [speaking, setSpeaking] = useState({ active: null, ids: [] });
  const [reactions, setReactions] = useState([]);
  const [sharing, setSharing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [captionLines, setCaptionLines] = useState({});
  const [transcript, setTranscript] = useState([]);
  const [speech, setSpeech] = useState("idle");
  const [board, setBoard] = useState([]);
  const captionLang = prefs().captionLang ?? defaultCaptionLang();

  const socket = useRef(null);
  const rtc = useRef(null);
  const screenTrack = useRef(null);
  const serverScreen = useRef(null);
  const serverRecordingMine = useRef(false);
  const recordingWaiters = useRef([]);
  const recorder = useRef(null);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const remotesRef = useRef(remotes);
  remotesRef.current = remotes;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const act = useCallback((action) => socket.current?.act(action), []);

  const stopShare = useCallback(() => {
    if (!screenTrack.current) return;
    screenTrack.current.stop();
    screenTrack.current = null;
    rtc.current?.setTrack("screen", null);
    setSharing(false);
    socket.current?.act({ type: "screen", streamId: null });
  }, []);

  const stopRecording = useCallback(async () => {
    const r = recorder.current;
    if (!r) return;
    recorder.current = null;
    setRecording(false);
    await r.stop();
    if (!r.upload) return notifyRef.current(T.recordingSaved, "success");
    await r.upload.queue;
    if (r.upload.failed) return;
    await api.finishRecording(r.upload.id, Date.now() - r.upload.startedAt).catch(() => {});
    notifyRef.current(T.recordingUploaded, "success");
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    setPhase("connecting");
    setGoneReason(null);
    setRoom(null);
    let mediaId = null;
    let ice = { iceServers: [] };
    const relayOnly = new URLSearchParams(location.search).get("relay") === "1";
    const iceFrom = (msg) => ({ iceServers: msg.ice?.iceServers ?? [], iceTransportPolicy: relayOnly ? "relay" : "all" });
    const say = (...a) => notifyRef.current(...a);

    const freshMedia = (id) => {
      rtc.current?.close();
      setRemotes({});
      mediaId = id;
      rtc.current = createSfuMedia({
        request: (op, data) => socket.current.request(op, data),
        ice,
        onRemote: (peerId, streams) =>
          setRemotes((r) => {
            const next = { ...r };
            if (streams) next[peerId] = { ...streams, v: (r[peerId]?.v ?? 0) + 1 };
            else delete next[peerId];
            return next;
          }),
      });
      rtc.current.setTrack("audio", mediaRef.current.audioTrack);
      rtc.current.setTrack("video", mediaRef.current.videoTrack);
      rtc.current.start();
    };

    const shutdown = (reason) => {
      rtc.current?.close();
      rtc.current = null;
      setRemotes({});
      stopShare();
      stopRecording();
      setGoneReason(reason);
      setPhase("gone");
    };

    const onEvent = (e) => {
      const m = mediaRef.current;
      switch (e.kind) {
        case "admitted":
          setPhase("in");
          break;
        case "reaction": {
          const id = `${e.from}-${performance.now()}`;
          setReactions((r) => [...r.slice(-20), { id, from: e.from, emoji: e.emoji, left: 10 + Math.random() * 30 }]);
          setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 4000);
          break;
        }
        case "muted":
          m.setMicOn(false);
          say(T.muted(e.by), "info");
          break;
        case "askUnmute":
          say(T.askUnmute(e.by), "info", { action: { label: T.unmute, onClick: () => mediaRef.current.setMicOn(true) } });
          break;
        case "videoStopped":
          m.setCamOn(false);
          say(T.videoStopped(e.by), "info");
          break;
        case "knock":
          say(T.knock(e.name), "info", { action: { label: T.admit, onClick: () => socket.current?.act({ type: "admit", id: e.id }) } });
          break;
        case "recording":
          say(e.on ? T.recordingOn : T.recordingOff, e.on ? "warning" : "info");
          break;
        case "poll":
          say(T.poll, "info");
          break;
        case "broadcast":
          say(T.broadcast(e.from, e.text), "info");
          break;
        case "breakoutOpened":
          say(T.breakoutOpened, "info");
          break;
        case "wb.stroke":
          setBoard((b) => [...b, e.stroke]);
          break;
        case "wb.remove":
          setBoard((b) => b.filter((st) => st.id !== e.id));
          break;
        case "wb.clear":
          setBoard([]);
          break;
        case "wb.board":
          setBoard(e.strokes);
          break;
        case "caption":
          setCaptionLines((lines) => ({ ...lines, [e.from]: { name: e.name, text: e.text, final: e.final, at: Date.now() } }));
          if (e.final) setTranscript((t) => [...t, { name: e.name, text: e.text, at: Date.now() }]);
          break;
        default:
      }
    };

    const onState = (next) => {
      setRoom(next);
      setPhase("in");
      if (mediaId !== next.you) freshMedia(next.you);
      rtc.current.sync(wantedPeers(next));
      const me = next.participants.find((p) => p.id === next.you);
      if (!me) return;
      if (serverScreen.current && !me.screen) stopShare();
      else if (me.screen && !screenTrack.current) socket.current?.act({ type: "screen", streamId: null });
      else if (me.screen && !serverScreen.current) rtc.current.setTrack("screen", screenTrack.current);
      serverScreen.current = me.screen;
      const mine = next.recording?.by === me.id;
      if (serverRecordingMine.current && !mine) stopRecording();
      serverRecordingMine.current = mine;
      if (mine) recordingWaiters.current.splice(0).forEach((resolve) => resolve());
    };

    socket.current = connectRoom({
      code,
      clientId: clientId(),
      name,
      audio: mediaRef.current.micOn,
      video: mediaRef.current.camOn,
      onStatus: setStatus,
      onMessage: (msg) => {
        switch (msg.t) {
          case "joined":
            ice = iceFrom(msg);
            if (msg.resumed || mediaId !== msg.you) freshMedia(msg.you);
            setPhase("in");
            break;
          case "waiting":
            ice = iceFrom(msg);
            setPhase("waiting");
            break;
          case "state":
            onState(msg.room);
            break;
          case "sfu-event":
            rtc.current?.handleEvent(msg);
            break;
          case "event":
            onEvent(msg);
            break;
          case "kicked":
            shutdown(msg.reason);
            break;
          case "error":
            if (msg.action === "media") {
              mediaRef.current.setMicOn(false);
              say(T.noUnmute, "warning");
            } else if (msg.action) {
              if (msg.action === "screen") stopShare();
              say(T.errors[msg.code] ?? T.errors.invalid, "error");
            } else shutdown(msg.code);
            break;
          default:
        }
      },
    });
    return () => {
      socket.current?.close();
      socket.current = null;
      rtc.current?.close();
      rtc.current = null;
      stopShare();
      stopRecording();
    };
  }, [enabled, code, name, stopShare, stopRecording]);

  useEffect(() => {
    rtc.current?.setTrack("audio", media.audioTrack);
    rtc.current?.setTrack("video", media.videoTrack);
  }, [media.audioTrack, media.videoTrack]);

  const me = room?.participants.find((p) => p.id === room.you) ?? null;
  const myId = me?.id ?? null;

  useEffect(() => {
    if (!me) return;
    if (me.audio !== media.micOn || me.video !== media.camOn) socket.current?.act({ type: "media", audio: media.micOn, video: media.camOn });
  }, [me, media.micOn, media.camOn]);

  /* One meter per audio track, kept across renders; state changes only when who is speaking changes. */
  useEffect(() => {
    if (phase !== "in" || !myId) return undefined;
    const meters = new Map();
    const timer = setInterval(() => {
      const sources = Object.fromEntries(Object.entries(remotesRef.current).map(([id, s]) => [id, s.cam]));
      sources[myId] = mediaRef.current.stream;
      const live = new Set();
      const levels = {};
      for (const [id, stream] of Object.entries(sources)) {
        const key = `${id}:${stream.getAudioTracks()[0]?.id}`;
        live.add(key);
        if (!meters.has(key)) meters.set(key, levelMeter(stream));
        levels[id] = meters.get(key).level();
      }
      for (const [key, meter] of meters) {
        if (!live.has(key)) {
          meter.stop();
          meters.delete(key);
        }
      }
      const ids = Object.keys(levels).filter((id) => levels[id] > SPEAKING).sort();
      setSpeaking((prev) => {
        const active = louder(levels, prev.active);
        return active === prev.active && ids.join() === prev.ids.join() ? prev : { active, ids };
      });
    }, 250);
    return () => {
      clearInterval(timer);
      for (const meter of meters.values()) meter.stop();
    };
  }, [phase, myId]);

  /* The whiteboard's strokes arrive as events; fetch the whole board whenever one opens in my room. */
  const boardKey = room?.whiteboard.open && room.whiteboard.breakout === me?.breakout ? `${room.whiteboard.by}:${me?.breakout}` : null;
  useEffect(() => {
    setBoard([]);
    if (boardKey) socket.current?.act({ type: "wb.sync" });
  }, [boardKey]);

  /* Captions: once anyone in my room has them on, my browser captions my own voice on-device. */
  const captionsWanted = !!me && !!room?.participants.some((p) => p.captions && p.breakout === me.breakout);

  useEffect(() => {
    if (captionsWanted && speech === "idle") speechStatus(captionLang).then(setSpeech);
  }, [captionsWanted, speech, captionLang]);

  useEffect(() => {
    if (!captionsWanted || speech !== "available" || !media.micOn || !media.audioTrack) return undefined;
    let lastSent = 0;
    const t = startTranscriber({
      lang: captionLang,
      track: media.audioTrack,
      onText: (text, final) => {
        const now = Date.now();
        if (!final && now - lastSent < 300) return;
        lastSent = now;
        socket.current?.act({ type: "caption", text: text.slice(-300), final });
      },
    });
    return () => t.stop();
  }, [captionsWanted, speech, media.micOn, media.audioTrack, captionLang]);

  const downloadSpeech = useCallback(async () => {
    setSpeech("downloading");
    await installSpeech(captionLang).catch(() => {});
    setSpeech(await speechStatus(captionLang));
  }, [captionLang]);

  const toggleCaptions = useCallback(() => socket.current?.act({ type: "captions", on: !me?.captions }), [me?.captions]);

  const saveTranscript = useCallback(() => {
    const lines = transcript.map((l) => `[${new Date(l.at).toLocaleTimeString()}] ${l.name}: ${l.text}`).join("\n");
    downloadBlob(new Blob([`${room?.title ?? "Meeting"} (${code})\n\n${lines}\n`], { type: "text/plain" }), `yac-meet-${code}-transcript.txt`);
  }, [transcript, room?.title, code]);

  /* People who join after recording starts are mixed in too. */
  useEffect(() => {
    if (!recording) return;
    for (const r of Object.values(remotes)) recorder.current?.addAudio(r.cam);
  }, [recording, remotes]);

  const startShare = useCallback(async () => {
    try {
      const track = await getScreenTrack();
      screenTrack.current = track;
      track.onended = stopShare;
      setSharing(true);
      socket.current?.act({ type: "screen", streamId: "screen" });
    } catch (err) {
      if (err?.name !== "NotAllowedError") notify(T.shareFailed, "error");
    }
  }, [notify, stopShare]);

  const toggleRecording = useCallback(
    async (root) => {
      if (recorder.current) {
        await stopRecording();
        socket.current?.act({ type: "record", on: false });
        return;
      }
      socket.current?.act({ type: "record", on: true });
      let upload = null;
      if (signedIn) {
        await new Promise((resolve) => {
          recordingWaiters.current.push(resolve);
          setTimeout(resolve, 5000);
        });
        upload = await api.startRecording(code).then(
          (rec) => ({ id: rec.id, queue: Promise.resolve(), failed: false, startedAt: Date.now() }),
          () => null,
        );
      }
      const onChunk = upload
        ? (blob) => {
            upload.queue = upload.queue
              .then(() => !upload.failed && api.uploadChunk(upload.id, blob))
              .catch(() => {
                if (upload.failed) return;
                upload.failed = true;
                notifyRef.current(T.uploadFailed, "error");
              });
          }
        : undefined;
      const streams = [mediaRef.current.stream, ...Object.values(remotesRef.current).map((r) => r.cam)];
      recorder.current = startRecording({ root, audioStreams: streams, fileName: recordingName(code), onChunk });
      recorder.current.upload = upload;
      setRecording(true);
    },
    [code, signedIn, stopRecording],
  );

  const leave = useCallback(() => {
    socket.current?.leave();
    rtc.current?.close();
    rtc.current = null;
    setRemotes({});
    stopShare();
    stopRecording();
    setGoneReason("left");
    setPhase("gone");
  }, [stopShare, stopRecording]);

  return {
    phase,
    goneReason,
    status,
    room,
    me,
    remotes,
    speaking,
    reactions,
    sharing,
    recording,
    board,
    boardOpen: !!boardKey,
    captionLines,
    transcript,
    speech,
    captionsWanted,
    toggleCaptions,
    downloadSpeech,
    saveTranscript,
    act,
    startShare,
    stopShare,
    toggleRecording,
    leave,
  };
}
