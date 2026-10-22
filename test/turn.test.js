import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { randomBytes } from "node:crypto";
import { startTurn } from "../server/turn.js";

const BINDING_REQUEST = 0x0001;
const ALLOCATE_REQUEST = 0x0003;
const COOKIE = 0x2112a442;

function stun(type, port) {
  const id = randomBytes(12);
  const msg = Buffer.alloc(20);
  msg.writeUInt16BE(type, 0);
  msg.writeUInt16BE(0, 2);
  msg.writeUInt32BE(COOKIE, 4);
  id.copy(msg, 8);
  return new Promise((resolve, reject) => {
    const sock = createSocket("udp4");
    const timer = setTimeout(() => (sock.close(), reject(new Error("no reply"))), 2000);
    sock.on("message", (reply) => {
      if (!reply.subarray(8, 20).equals(id)) return;
      clearTimeout(timer);
      sock.close();
      resolve(reply.readUInt16BE(0));
    });
    sock.send(msg, port, "127.0.0.1");
  });
}

describe("TURN relay", () => {
  let turn;
  before(async () => (turn = await startTurn({ port: 0 })));
  after(() => turn.stop());

  test("answers STUN binding requests on loopback", async () => {
    assert.equal(await stun(BINDING_REQUEST, turn.port), 0x0101);
  });

  test("refuses to relay without credentials", async () => {
    assert.equal(await stun(ALLOCATE_REQUEST, turn.port), 0x0113);
  });

  test("hands out a turn: URL on its own port with per-boot credentials", () => {
    const [server] = turn.iceServers;
    assert.deepEqual(server.urls, [`turn:127.0.0.1:${turn.port}?transport=udp`]);
    assert.ok(server.username.length >= 8);
    assert.ok(server.credential.length >= 16);
  });
});

test("a port that is already taken fails loudly", async () => {
  const first = await startTurn({ port: 0 });
  await assert.rejects(startTurn({ port: first.port }), /EADDRINUSE/);
  first.stop();
});
