import { useCallback, useEffect, useState } from "react";
import { useNotifications } from "@kasumi/ui";
import { COPY } from "@/copy.js";

export function useNow(ms = 1000, on = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return now;
}

export function useCountdown(at) {
  const now = useNow(1000, at != null);
  return at == null ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

export function useCopy() {
  const { notify } = useNotifications();
  return useCallback(
    (text, done) =>
      navigator.clipboard.writeText(text).then(
        () => notify(done, "success"),
        () => notify(COPY.toast.copyFailed, "error"),
      ),
    [notify],
  );
}
