/*
 * Encryption at rest with AES-256-GCM.
 *
 * The master key comes from MEET_MASTER_KEY (base64, 32 bytes); production refuses to start
 * without it. In development it falls back to a random key file in the data folder.
 * MEET_MASTER_KEY_PREVIOUS (comma-separated) keeps older keys readable while
 * `npm run rotate-key` re-seals everything with the current one.
 *
 *   sealed text:  "v1." + base64(iv | tag | ciphertext)   (2-step secrets, recording keys, SSO secrets)
 *   stream frame: [u32 length][12 iv][16 tag][ciphertext]  (recording files; each recording has its own key)
 *   legacy JSON:  {"v":1,"iv":b64,"tag":b64,"data":b64}     (read once, for the import of pre-database data)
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

function parseKey(b64, name) {
  const key = Buffer.from(b64.trim(), "base64");
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded`);
  return key;
}

export function masterKeys({ env = process.env, dataDir } = {}) {
  const previous = (env.MEET_MASTER_KEY_PREVIOUS ?? "").split(",").filter(Boolean).map((k) => parseKey(k, "MEET_MASTER_KEY_PREVIOUS"));
  if (env.MEET_MASTER_KEY) return [parseKey(env.MEET_MASTER_KEY, "MEET_MASTER_KEY"), ...previous];
  if (env.NODE_ENV === "production") throw new Error("MEET_MASTER_KEY is required in production");
  const keyDir = join(dataDir, "keys");
  const keyFile = join(keyDir, "master.key");
  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  if (!existsSync(keyFile)) writePrivate(keyFile, randomBytes(32));
  return [readFileSync(keyFile), ...previous];
}

export function openVault(keys) {
  const [current] = keys;

  function openAny(env) {
    for (const key of keys) {
      try {
        return open(key, env);
      } catch {
        /* try the next key */
      }
    }
    throw new Error("vault: no key opens this value");
  }

  return {
    sealText(text) {
      if (text == null) return null;
      const { iv, tag, data } = seal(current, Buffer.from(String(text)));
      return `v1.${Buffer.concat([iv, tag, data]).toString("base64")}`;
    },
    openText(sealed) {
      if (sealed == null) return null;
      const buf = Buffer.from(String(sealed).slice(3), "base64");
      return openAny({ iv: buf.subarray(0, 12), tag: buf.subarray(12, 28), data: buf.subarray(28) }).toString();
    },
    readLegacyJson(file, fallback) {
      if (!existsSync(file)) return fallback;
      const raw = JSON.parse(readFileSync(file, "utf8"));
      if (raw?.v !== 1 || !raw.iv) return raw;
      const env = { iv: Buffer.from(raw.iv, "base64"), tag: Buffer.from(raw.tag, "base64"), data: Buffer.from(raw.data, "base64") };
      return JSON.parse(openAny(env).toString());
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
