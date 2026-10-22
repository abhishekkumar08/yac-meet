/*
 * Captions of your own voice with Chrome's on-device speech recognition.
 * processLocally = true keeps audio on this computer; if the browser can't
 * promise that, we don't transcribe at all (never a cloud fallback).
 * available() is only called once captions are on in the meeting.
 */
const Recognition = () => window.SpeechRecognition || window.webkitSpeechRecognition;

export const CAPTION_LANGS = ["en-US", "en-GB", "en-IN", "hi-IN", "es-ES", "fr-FR", "de-DE", "ja-JP"];
export const defaultCaptionLang = () => (CAPTION_LANGS.includes(navigator.language) ? navigator.language : "en-US");

/* "available" | "downloadable" | "downloading" | "unavailable" | "unsupported" */
export async function speechStatus(lang) {
  const R = Recognition();
  if (!R?.available || !("processLocally" in R.prototype)) return "unsupported";
  try {
    return await R.available({ langs: [lang], processLocally: true });
  } catch {
    return "unsupported";
  }
}

export const installSpeech = (lang) => Recognition().install({ langs: [lang], processLocally: true });

export function startTranscriber({ lang, track, onText }) {
  const R = Recognition();
  const rec = new R();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.processLocally = true;
  let running = true;
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) onText(e.results[i][0].transcript, e.results[i].isFinal);
  };
  rec.onerror = (e) => {
    if (["not-allowed", "language-not-supported", "service-not-allowed"].includes(e.error)) running = false;
  };
  const begin = () => {
    try {
      rec.start(track);
    } catch {
      rec.start();
    }
  };
  rec.onend = () => running && begin();
  begin();
  return {
    stop() {
      running = false;
      rec.abort();
    },
  };
}
