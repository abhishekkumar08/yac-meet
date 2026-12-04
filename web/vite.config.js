import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { kasumi } from "@kasumi/ui/vite";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const api = `http://127.0.0.1:${process.env.API_PORT ?? 3141}`;
const lan = process.env.MEET_LAN === "1";
const cert = fileURLToPath(new URL("../data/cert/", import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), kasumi()],
  define: { "import.meta.env.APP_VERSION": JSON.stringify(pkg.version) },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("../shared", import.meta.url)),
    },
  },
  server: {
    port: Number(process.env.WEB_PORT ?? 3140),
    strictPort: true,
    host: lan ? "0.0.0.0" : "127.0.0.1",
    https: lan && existsSync(`${cert}key.pem`) ? { key: readFileSync(`${cert}key.pem`), cert: readFileSync(`${cert}cert.pem`) } : undefined,
    // Keep the page's Host so the server can match it against Origin (CSRF and WebSocket checks).
    proxy: { "/api": { target: api, changeOrigin: false }, "/ws": { target: api, ws: true, changeOrigin: false } },
  },
});
