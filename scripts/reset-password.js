import { fileURLToPath } from "node:url";
import { openAccounts } from "../server/accounts.js";

const email = process.argv[2];
if (!email) {
  console.error("Usage: npm run reset-password -- <email>");
  process.exit(1);
}
const dataDir = process.env.MEET_DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url));
const temp = await openAccounts(dataDir).resetPassword(email);
if (!temp) {
  console.error("No account with that email.");
  process.exit(1);
}
console.log(`One-time password (shown once, must be changed at next sign-in): ${temp}`);
console.log("Restart the server if it is running so it reloads accounts.");
