/*
 * Opt-in TURN relay inside our own process (node-turn, UDP only). For
 * networks where browsers can't reach each other directly: media goes
 * browser → this Mac → browser instead. Credentials are random per boot
 * and only handed to people who joined a meeting.
 */
import { randomBytes } from "node:crypto";
import Turn from "node-turn";

const NONCE_MS = 60 * 60 * 1000;

export async function startTurn({ port = 3478, ips = ["127.0.0.1"] } = {}) {
  const username = `ym-${randomBytes(6).toString("hex")}`;
  const credential = randomBytes(18).toString("base64url");
  const server = new Turn({
    listeningIps: ips,
    relayIps: ips,
    listeningPort: port,
    authMech: "long-term",
    realm: "yac-meet",
    credentials: { [username]: credential },
    debugLevel: "OFF",
    log: () => {},
  });
  /* node-turn's nonces use Math.random and hold the process open for an hour each. */
  const auth = server.authentification;
  auth.generateNonce = () => {
    const nonce = randomBytes(16).toString("hex");
    auth.nonces[nonce] = { ttl: Date.now() + NONCE_MS };
    setTimeout(() => delete auth.nonces[nonce], NONCE_MS).unref();
    return nonce;
  };
  server.start();

  try {
    await Promise.all(
      server.network.sockets.map(
        (sock) =>
          new Promise((resolve, reject) => {
            sock.once("listening", resolve);
            sock.once("error", reject);
          }),
      ),
    );
  } catch (err) {
    server.stop();
    throw err;
  }

  const bound = server.network.sockets[0].address().port;
  return {
    port: bound,
    iceServers: [{ urls: ips.map((ip) => `turn:${ip}:${bound}?transport=udp`), username, credential }],
    stop: () => server.stop(),
  };
}
