/*
 * Media server (mediasoup) on this Mac. One worker, one shared UDP/TCP port
 * (WebRtcServer), one router per room or breakout ("code:main", "code:b1").
 *
 *   browser ─send transport─► producer (mic | cam | screen)
 *                                  │  router for its room
 *   browser ◄─recv transport── consumer (one per remote producer)
 *
 * The hub decides who may do what (admitted, which room, who presents);
 * this module only keeps mediasoup objects per peer and enforces their shape.
 */
import * as mediasoup from "mediasoup";

const CODECS = [
  { kind: "audio", mimeType: "audio/opus", clockRate: 48000, channels: 2 },
  { kind: "video", mimeType: "video/VP8", clockRate: 90000, parameters: { "x-google-start-bitrate": 1000 } },
];
const SOURCES = { mic: "audio", cam: "video", screen: "video" };

export class SfuError extends Error {}

export async function startSfu({ port, ips = ["127.0.0.1"], announced = null } = {}) {
  const worker = await mediasoup.createWorker({ logLevel: "error" });
  const listenInfos = ips.flatMap((ip) =>
    ["udp", "tcp"].map((protocol) => ({ protocol, ip, ...(announced && ip === "0.0.0.0" ? { announcedAddress: announced } : {}), ...(port ? { port } : {}) })),
  );
  const webRtcServer = await worker.createWebRtcServer({ listenInfos });
  const routers = new Map();
  const peers = new Map();
  /* Capacity guard: the highest simulcast layer forwarded per media room (set by the hub). */
  const caps = new Map();
  const applyCap = (consumer, layer) =>
    consumer.type === "simulcast" && consumer.appData.source === "cam" && !consumer.closed ? consumer.setPreferredLayers({ spatialLayer: layer, temporalLayer: 2 }).catch(() => {}) : null;

  function setCap(key, layer) {
    if (caps.get(key) === layer) return;
    caps.set(key, layer);
    for (const peer of peers.values()) if (peer.key === key) for (const c of peer.consumers.values()) applyCap(c, layer);
  }

  const router = (key) => {
    if (!routers.has(key)) routers.set(key, worker.createRouter({ mediaCodecs: CODECS }));
    return routers.get(key);
  };

  const peerOf = (pid) => {
    const peer = peers.get(pid);
    if (!peer) throw new SfuError("not_joined");
    return peer;
  };

  function closePeer(pid) {
    const peer = peers.get(pid);
    if (!peer) return;
    peers.delete(pid);
    for (const t of peer.transports.values()) t.close();
    if (![...peers.values()].some((p) => p.key === peer.key)) {
      routers.get(peer.key)?.then((r) => r.close());
      routers.delete(peer.key);
      caps.delete(peer.key);
    }
  }

  const producersIn = (key, except) =>
    [...peers.entries()].filter(([pid, p]) => p.key === key && pid !== except).flatMap(([pid, p]) => [...p.producers.values()].map((pr) => ({ producerId: pr.id, peerId: pid, source: pr.appData.source })));

  /* notify(pids, event) is supplied by the hub to reach other peers' sockets. */
  async function handle({ pid, key, op, data = {}, canScreen, notify }) {
    if (op === "join") {
      if (peers.get(pid)?.key !== key) {
        closePeer(pid);
        peers.set(pid, { key, transports: new Map(), producers: new Map(), consumers: new Map() });
      }
      return { rtpCapabilities: (await router(key)).rtpCapabilities, producers: producersIn(key, pid) };
    }

    const peer = peerOf(pid);
    if (peer.key !== key) throw new SfuError("moved");
    const r = await router(key);

    if (op === "transport") {
      if (!["send", "recv"].includes(data.direction)) throw new SfuError("invalid");
      peer.transports.get(data.direction)?.close();
      const t = await r.createWebRtcTransport({ webRtcServer, enableUdp: true, enableTcp: true, preferUdp: true, appData: { direction: data.direction } });
      if (peers.get(pid) !== peer) {
        t.close();
        throw new SfuError("moved");
      }
      peer.transports.set(data.direction, t);
      return { id: t.id, iceParameters: t.iceParameters, iceCandidates: t.iceCandidates, dtlsParameters: t.dtlsParameters };
    }

    const transport = (id) => {
      const t = [...peer.transports.values()].find((x) => x.id === id);
      if (!t) throw new SfuError("not_found");
      return t;
    };

    if (op === "connect") {
      await transport(data.transportId).connect({ dtlsParameters: data.dtlsParameters });
      return {};
    }

    if (op === "produce") {
      const t = transport(data.transportId);
      if (t.appData.direction !== "send" || SOURCES[data.source] !== data.kind) throw new SfuError("invalid");
      if (data.source === "screen" && !canScreen) throw new SfuError("forbidden");
      peer.producers.get(data.source)?.close();
      const producer = await t.produce({ kind: data.kind, rtpParameters: data.rtpParameters, appData: { source: data.source } });
      if (peers.get(pid) !== peer) {
        producer.close();
        throw new SfuError("moved");
      }
      peer.producers.set(data.source, producer);
      const others = [...peers.entries()].filter(([id, p]) => p.key === key && id !== pid).map(([id]) => id);
      notify(others, { event: "newProducer", producerId: producer.id, peerId: pid, source: data.source });
      producer.observer.once("close", () => {
        if (peer.producers.get(data.source) === producer) peer.producers.delete(data.source);
      });
      return { id: producer.id };
    }

    if (op === "closeProducer") {
      peer.producers.get(data.source)?.close();
      return {};
    }

    if (op === "consume") {
      const t = peer.transports.get("recv");
      const owner = [...peers.values()].find((p) => p.key === key && [...p.producers.values()].some((x) => x.id === data.producerId));
      if (!t || !owner || !r.canConsume({ producerId: data.producerId, rtpCapabilities: data.rtpCapabilities })) throw new SfuError("not_found");
      for (const [id, old] of peer.consumers) {
        if (old.producerId === data.producerId) {
          old.close();
          peer.consumers.delete(id);
        }
      }
      const source = [...owner.producers.values()].find((x) => x.id === data.producerId).appData.source;
      const consumer = await t.consume({ producerId: data.producerId, rtpCapabilities: data.rtpCapabilities, paused: true, appData: { source } });
      if (peers.get(pid) !== peer) {
        consumer.close();
        throw new SfuError("moved");
      }
      peer.consumers.set(consumer.id, consumer);
      if (caps.has(key)) await applyCap(consumer, caps.get(key));
      consumer.on("transportclose", () => peer.consumers.delete(consumer.id));
      consumer.on("producerclose", () => {
        peer.consumers.delete(consumer.id);
        notify([pid], { event: "producerClosed", producerId: data.producerId });
      });
      return { id: consumer.id, producerId: data.producerId, kind: consumer.kind, rtpParameters: consumer.rtpParameters, source };
    }

    if (op === "resume") {
      const consumer = peer.consumers.get(data.consumerId);
      if (!consumer) throw new SfuError("not_found");
      await consumer.resume();
      return {};
    }

    throw new SfuError("invalid");
  }

  return {
    handle,
    closePeer,
    keyOf: (pid) => peers.get(pid)?.key ?? null,
    setCap,
    capOf: (key) => caps.get(key) ?? null,
    alive: () => !worker.closed,
    closeSource: (pid, source) => peers.get(pid)?.producers.get(source)?.close(),
    close: () => worker.close(),
  };
}
