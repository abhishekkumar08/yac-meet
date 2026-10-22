import { fileURLToPath } from "node:url";
import { startServer } from "./app.js";

const port = Number(process.env.API_PORT ?? 3141);
const dataDir = process.env.MEET_DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url));

const server = await startServer({ port, dataDir });
console.log(`yac meet API + signalling on http://127.0.0.1:${server.port}`);
