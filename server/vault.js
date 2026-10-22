/*
 * Encryption at rest. One AES-256-GCM master key per data folder
 * (data/keys/master.key, owner-only) seals the JSON stores. Recordings get
 * their own random key each, kept in the sealed index, so deleting the key
 * erases the recording even if the file lingers on disk.
 *
 *   sealed JSON:  {"v":1,"iv":b64,"tag":b64,"data":b64}
 *   stream frame: [u32 length][12 iv][16 tag][ciphertext]
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ALG = "aes-256-gcm";

function seal(key, plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALG, key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function open(key, { iv, tag, data }) {
  const decipher = createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export function writePrivate(file, data) {
  writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  chmodSync(file, 0o600);
}

export function openVault(dataDir) {
  const keyDir = join(dataDir, "keys");
  const keyFile = join(keyDir, "master.key");
  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  if (!existsSync(keyFile)) writePrivate(keyFile, randomBytes(32));
  const master = readFileSync(keyFile);

  return {
    writeJson(file, value) {
      const { iv, tag, data } = seal(master, Buffer.from(JSON.stringify(value)));
      writePrivate(file, JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: tag.toString("base64"), data: data.toString("base64") }));
    },
    readJson(file, fallback) {
      if (!existsSync(file)) return fallback;
      const raw = JSON.parse(readFileSync(file, "utf8"));
      if (raw?.v !== 1 || !raw.iv) return raw;
      const env = { iv: Buffer.from(raw.iv, "base64"), tag: Buffer.from(raw.tag, "base64"), data: Buffer.from(raw.data, "base64") };
      return JSON.parse(open(master, env).toString());
    },
    newKey: () => randomBytes(32),
    sealChunk(key, plain) {
      const { iv, tag, data } = seal(key, plain);
      const head = Buffer.alloc(4);
      head.writeUInt32BE(data.length);
      return Buffer.concat([head, iv, tag, data]);
    },
    openChunks(key, buf) {
      const out = [];
      for (let at = 0; at < buf.length; ) {
        const len = buf.readUInt32BE(at);
        const iv = buf.subarray(at + 4, at + 16);
        const tag = buf.subarray(at + 16, at + 32);
        const data = buf.subarray(at + 32, at + 32 + len);
        out.push(open(key, { iv, tag, data }));
        at += 32 + len;
      }
      return out;
    },
  };
}
