import { Copy } from "lucide-react";
import { Button, DescriptionList, useNotifications } from "@kasumi/ui";
import { COPY } from "@/copy.js";
import { meetingUrl } from "@/lib/api.js";

const I = COPY.info;

export function Info({ m }) {
  const { notify } = useNotifications();
  const { room } = m;
  const url = meetingUrl(room.code);
  const copy = () => navigator.clipboard?.writeText(`${room.title}\n${url}`).then(() => notify(I.copied, "success"), () => {});
  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-semibold text-fg">{I.joining}</h3>
      <p className="break-all font-mono text-sm text-fg" data-testid="meeting-link">
        {url}
      </p>
      <Button variant="outline" onClick={copy}>
        <Copy className="h-4 w-4" aria-hidden="true" /> {I.copy}
      </Button>
      <DescriptionList
        items={[
          { label: I.code, value: room.code },
          { label: I.started, value: new Date(room.startedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) },
        ]}
      />
      <p className="text-xs text-fg-subtle">{I.lan}</p>
    </div>
  );
}
