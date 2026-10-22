/*
 * Media through the server (mediasoup-client). One send transport carries
 * mic, camera and screen; one receive transport carries everyone else.
 * Hands the UI the same shape the mesh did: onRemote(peerId, { cam, screen }).
 */
import { Device } from "mediasoup-client";

const SIMULCAST = [
  { rid: "r0", maxBitrate: 150_000, scaleResolutionDownBy: 4 },
  { rid: "r1", maxBitrate: 500_000, scaleResolutionDownBy: 2 },
  { rid: "r2", maxBitrate: 1_200_000 },
];
const SLOT_SOURCE = { audio: "mic", video: "cam", screen: "screen" };

export function createSfuMedia({ request, onRemote, ice = { iceServers: [] } }) {
  let device = null;
  let sendT = null;
  let recvT = null;
  let closed = false;
  let starting = null;
  const local = { audio: null, video: null, screen: null };
  const producers = new Map();
  const consumers = new Map();
  const peers = new Map();

  const streamsOf = (peerId) => {
    if (!peers.has(peerId)) peers.set(peerId, { cam: new MediaStream(), screen: new MediaStream() });
    return peers.get(peerId);
  };

  const transportFor = (direction, params) => {
    const t = direction === "send" ? device.createSendTransport({ ...params, ...ice }) : device.createRecvTransport({ ...params, ...ice });
    t.on("connect", ({ dtlsParameters }, ok, fail) => request("connect", { transportId: t.id, dtlsParameters }).then(ok, fail));
    if (direction === "send") {
      t.on("produce", ({ kind, rtpParameters, appData }, ok, fail) => request("produce", { transportId: t.id, kind, rtpParameters, source: appData.source }).then(ok, fail));
    }
    t.on("connectionstatechange", (state) => {
      if (state === "failed") t.restartIce?.({ iceParameters: params.iceParameters }).catch(() => {});
    });
    return t;
  };

  async function consume({ producerId, peerId }) {
    if (closed || !recvT) return;
    const c = await request("consume", { producerId, rtpCapabilities: device.rtpCapabilities }).catch(() => null);
    if (!c || closed) return;
    const consumer = await recvT.consume({ id: c.id, producerId, kind: c.kind, rtpParameters: c.rtpParameters });
    consumers.set(producerId, { consumer, peerId, source: c.source });
    const target = streamsOf(peerId)[c.source === "screen" ? "screen" : "cam"];
    for (const old of target.getTracks().filter((t) => t.kind === consumer.track.kind)) target.removeTrack(old);
    target.addTrack(consumer.track);
    onRemote(peerId, { ...streamsOf(peerId) });
    await request("resume", { consumerId: c.id }).catch(() => {});
  }

  function dropConsumer(producerId) {
    const entry = consumers.get(producerId);
    if (!entry) return;
    consumers.delete(producerId);
    entry.consumer.close();
    const s = streamsOf(entry.peerId)[entry.source === "screen" ? "screen" : "cam"];
    s.removeTrack(entry.consumer.track);
    onRemote(entry.peerId, { ...streamsOf(entry.peerId) });
  }

  async function produce(slot) {
    const track = local[slot];
    const existing = producers.get(slot);
    if (!sendT) return;
    if (existing) {
      if (slot === "screen" && !track) {
        existing.close();
        producers.delete(slot);
        await request("closeProducer", { source: "screen" }).catch(() => {});
      } else await existing.replaceTrack({ track });
      return;
    }
    if (!track) return;
    const options = { track, appData: { source: SLOT_SOURCE[slot] } };
    if (slot === "video") Object.assign(options, { encodings: SIMULCAST, codecOptions: { videoGoogleStartBitrate: 1000 } });
    producers.set(slot, await sendT.produce(options));
  }

  async function start() {
    const joined = await request("join");
    if (closed) return;
    device = new Device();
    await device.load({ routerRtpCapabilities: joined.rtpCapabilities });
    sendT = transportFor("send", await request("transport", { direction: "send" }));
    recvT = transportFor("recv", await request("transport", { direction: "recv" }));
    for (const slot of ["audio", "video", "screen"]) await produce(slot).catch(() => {});
    for (const p of joined.producers) consume(p);
  }

  function teardown() {
    for (const p of producers.values()) p.close();
    producers.clear();
    for (const id of [...consumers.keys()]) dropConsumer(id);
    sendT?.close();
    recvT?.close();
    sendT = recvT = null;
    for (const id of peers.keys()) onRemote(id, null);
    peers.clear();
  }

  const restart = () => {
    teardown();
    starting = start().catch(() => {});
    return starting;
  };

  return {
    screenStreamId: "screen",
    start: restart,
    restart,
    handleEvent(e) {
      if (e.event === "newProducer") consume(e);
      else if (e.event === "producerClosed") dropConsumer(e.producerId);
      else if (e.event === "reset") restart();
    },
    /* Remove people who left; their producers close server-side too. */
    sync(ids) {
      const keep = new Set(ids);
      for (const [producerId, entry] of consumers) if (!keep.has(entry.peerId)) dropConsumer(producerId);
      for (const id of [...peers.keys()]) {
        if (!keep.has(id)) {
          peers.delete(id);
          onRemote(id, null);
        }
      }
    },
    setTrack(slot, track) {
      local[slot] = track;
      Promise.resolve(starting).then(() => produce(slot)).catch(() => {});
    },
    close() {
      closed = true;
      teardown();
    },
  };
}
