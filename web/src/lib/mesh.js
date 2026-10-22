/*
 * Full-mesh WebRTC. One RTCPeerConnection per remote person, each with
 * three fixed transceivers so nothing renegotiates after the first offer:
 *
 *   audio (mic) ─┐ camOut stream      video (screen) ── screenOut stream
 *   video (cam) ─┘
 *
 * The impolite side (lower id) creates the three slots and makes the first
 * offer; the polite side adopts the slots the offer brings, in order
 * (addTransceiver slots are never matched to a remote offer). Perfect
 * negotiation settles glare on later renegotiations (ICE restarts).
 * No STUN/TURN by default: host candidates work on localhost and the LAN.
 * When the server runs its own relay, `ice` carries that turn: server.
 */
import { bitrateFor } from "@/lib/helpers.js";

export function createMesh({ myId, signal, onRemote, ice = { iceServers: [] } }) {
  const peers = new Map();
  const camOut = new MediaStream();
  const screenOut = new MediaStream();
  const local = { audio: null, video: null, screen: null };
  const SLOTS = ["audio", "video", "screen"];
  const OUT = { audio: camOut, video: camOut, screen: screenOut };

  const senders = (peer) => (peer.tx ? SLOTS.map((slot) => [slot, peer.tx[slot].sender]) : []);

  function adopt(peer, transceivers) {
    peer.tx = Object.fromEntries(SLOTS.map((slot, i) => [slot, transceivers[i]]));
    for (const slot of SLOTS) {
      const t = peer.tx[slot];
      t.direction = "sendrecv";
      t.sender.setStreams?.(OUT[slot]);
      t.sender.replaceTrack(local[slot]).catch(() => {});
    }
  }

  let lastCap = 0;

  function capPeer(peer, cap) {
    for (const [slot, sender] of senders(peer)) {
      if (slot === "audio") continue;
      const params = sender.getParameters();
      if (!params.encodings?.length) continue;
      params.encodings[0].maxBitrate = slot === "screen" ? Math.max(cap, 1_000_000) : cap;
      sender.setParameters(params).catch(() => {});
    }
  }

  function applyBitrate() {
    const cap = bitrateFor(peers.size);
    if (cap === lastCap) return;
    lastCap = cap;
    for (const peer of peers.values()) capPeer(peer, cap);
  }

  function makePeer(id) {
    const pc = new RTCPeerConnection(ice);
    const peer = {
      pc,
      polite: myId > id,
      makingOffer: false,
      ignoreOffer: false,
      streams: { cam: new MediaStream(), screen: new MediaStream() },
      tx: null,
    };
    if (!peer.polite) adopt(peer, SLOTS.map((slot) => pc.addTransceiver(slot === "audio" ? "audio" : "video", { streams: [OUT[slot]] })));

    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        signal(id, { description: pc.localDescription });
      } catch {
        /* superseded by a newer negotiation */
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => candidate && signal(id, { candidate });
    pc.ontrack = ({ track, transceiver }) => {
      const slot = pc.getTransceivers().indexOf(transceiver) === 2 ? "screen" : "cam";
      const target = peer.streams[slot];
      for (const old of target.getTracks().filter((t) => t.kind === track.kind)) target.removeTrack(old);
      target.addTrack(track);
      onRemote(id, { cam: peer.streams.cam, screen: peer.streams.screen });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") pc.restartIce();
    };
    peers.set(id, peer);
    onRemote(id, { cam: peer.streams.cam, screen: peer.streams.screen });
    return peer;
  }

  async function handleSignal(from, data) {
    const peer = peers.get(from) ?? makePeer(from);
    const { pc } = peer;
    try {
      if (data.description) {
        const collision = data.description.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(data.description);
        if (data.description.type === "offer") {
          if (!peer.tx) adopt(peer, pc.getTransceivers());
          await pc.setLocalDescription();
          signal(from, { description: pc.localDescription });
        }
        capPeer(peer, bitrateFor(peers.size));
      } else if (data.candidate) {
        await pc.addIceCandidate(data.candidate).catch((err) => {
          if (!peer.ignoreOffer) throw err;
        });
      }
    } catch {
      /* a stale description or candidate from a superseded negotiation; perfect negotiation recovers */
    }
  }

  function sync(ids) {
    const wanted = new Set(ids);
    for (const [id, peer] of peers) {
      if (!wanted.has(id)) {
        peer.pc.close();
        peers.delete(id);
        onRemote(id, null);
      }
    }
    for (const id of wanted) if (!peers.has(id)) makePeer(id);
    applyBitrate();
  }

  function setTrack(slot, track) {
    local[slot] = track;
    if (slot === "screen") {
      for (const t of screenOut.getTracks()) screenOut.removeTrack(t);
      if (track) screenOut.addTrack(track);
    }
    for (const peer of peers.values()) peer.tx?.[slot].sender.replaceTrack(track).catch(() => {});
  }

  return {
    screenStreamId: screenOut.id,
    sync,
    handleSignal,
    setTrack,
    close() {
      for (const peer of peers.values()) peer.pc.close();
      peers.clear();
    },
  };
}
