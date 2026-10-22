const LETTERS = "abcdefghijklmnopqrstuvwxyz";

function letters(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => LETTERS[b % 26]).join("");
}

export function newCode() {
  return `${letters(3)}-${letters(4)}-${letters(3)}`;
}

export function parseCode(input) {
  if (typeof input !== "string") return null;
  let s = input.trim().toLowerCase();
  try {
    if (/^https?:\/\//.test(s)) s = new URL(s).pathname.split("/").filter(Boolean).pop() ?? "";
  } catch {
    return null;
  }
  const flat = s.replace(/-/g, "");
  if (!/^[a-z]{10}$/.test(flat) || !/^[a-z]{3}-?[a-z]{4}-?[a-z]{3}$/.test(s)) return null;
  return `${flat.slice(0, 3)}-${flat.slice(3, 7)}-${flat.slice(7)}`;
}
