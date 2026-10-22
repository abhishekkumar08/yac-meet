import { cpSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../node_modules/@mediapipe/selfie_segmentation/", import.meta.url));
const to = fileURLToPath(new URL("../web/public/mediapipe/", import.meta.url));

if (existsSync(from)) cpSync(from, to, { recursive: true, filter: (f) => !f.endsWith(".d.ts") && !f.endsWith("package.json") && !f.endsWith("README.md") });
