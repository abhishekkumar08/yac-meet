import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { startServer } from "./app.js";

const port = Number(process.env.API_PORT ?? 3141);
const dataDir = process.env.MEET_DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url));
const lanIps = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
const turn = process.env.MEET_TURN === "1" ? { port: Number(process.env.MEET_TURN_PORT ?? 3478), ips: ["127.0.0.1", ...(process.env.MEET_LAN === "1" ? lanIps : [])] } : undefined;


const lan = process.env.MEET_LAN === "1";
const sfu = { port: Number(process.env.MEET_SFU_PORT ?? 3144), ips: lan ? ["0.0.0.0"] : ["127.0.0.1"], announced: lan ? lanIps[0] : null };

const server = await startServer({ port, dataDir, turn, sfu });
console.log(`yac meet API + signalling on http://127.0.0.1:${server.port}, media on ${sfu.announced ?? sfu.ips[0]}:${sfu.port}${turn ? `, relay on udp ${turn.ips.join(", ")}:${turn.port}` : ""}`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
