import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../data/cert/", import.meta.url));
if (existsSync(`${dir}cert.pem`)) process.exit(0);
mkdirSync(dir, { recursive: true });

const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => `IP:${i.address}`);
const san = ["DNS:localhost", "IP:127.0.0.1", ...ips].join(",");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "825", "-subj", "/CN=yac meet (local)", "-addext", `subjectAltName=${san}`, "-keyout", `${dir}key.pem`, "-out", `${dir}cert.pem`], { stdio: "inherit" });
console.log(`Self-signed certificate for ${san} in data/cert/. Your browser will warn once; accept it on each device.`);
