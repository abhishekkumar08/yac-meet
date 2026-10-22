# yac meet (working name)

Browser video meetings for YAC: start or join by link or code, a lobby with camera and mic preview, video
calls with screen share, chat, polls, Q&A, reactions, breakout rooms and full host controls. Local only:
no remote, nothing published, no outside media, TURN, STUN or analytics services (an optional relay runs on
this Mac itself).

The feature set follows the two well-known meeting products (browser-first join flow and layout,
desktop-first host controls). Public, logged-out join pages were looked at with REA for structure only
(see `docs/spec.md`). The name, look, copy and code are our own, built on the shared Kasumi design system.

## Run it

```bash
npm install
npm run dev        # API + signalling on http://127.0.0.1:3141, app on http://127.0.0.1:3140
```

Open http://127.0.0.1:3140, click **New meeting**, and open the link in a second tab or browser.

Other devices on your Wi-Fi: browsers only allow the camera on localhost or HTTPS, so run

```bash
npm run dev:lan    # makes a self-signed certificate in data/cert/ and serves https://<this-mac-ip>:3140
```

and accept the certificate warning once on each device. This listens on your local network only.

### Built-in relay (opt-in)

Calls normally go straight from browser to browser. If some networks can't reach each other directly
(a VPN, a strict firewall), turn on the relay that runs inside our own server on this Mac:

```bash
npm run dev:relay                  # relay on udp 127.0.0.1:3478
MEET_TURN=1 npm run dev:lan        # relay on this Mac's LAN addresses too
```

No outside services are involved: media goes browser → this Mac → browser. The relay's login is random each
time the server starts and is only given to people who joined a meeting. Add `?relay=1` to a meeting link to
force that browser to use only the relay (handy for troubleshooting). `MEET_TURN_PORT` changes the port.

## Checks

```bash
npm test           # node:test: room rules, meetings API, WebSocket hub, client helpers
npm run lint       # eslint, including Kasumi's design-system guard
npm run build      # production build of the web app
npm run test:e2e   # Playwright (Chromium, fake camera + mic, 2 tabs): waiting room, live video, chat, mute, end; relay-only call; ports 3142/3143, relay udp 3479
```

## How it fits together

| Folder | What |
| --- | --- |
| `shared/room.js` | Every room rule: join, waiting room, roles and host controls, chat, polls, Q&A, breakouts, reconnect grace, per-viewer snapshots |
| `server/` | `node:http` API for meetings (stored in `data/meetings.json`, host keys only as hashes), the `ws` hub (sessions, resume, signal relay within a room) and the opt-in TURN relay (`turn.js`, node-turn) |
| `web/src/lib/` | Socket with auto-resume, WebRTC mesh (perfect negotiation, ICE restart), devices, background blur (bundled model), speaking meter, local recorder |
| `web/src/pages`, `components` | Home, lobby, waiting, meeting, side panels; Kasumi components throughout; strings in `web/src/copy.js` |

Calls are a full mesh: every browser sends straight to every other one. It's good for up to about 8 people
on video (the hard cap is 12 per meeting).

## Privacy

- Nothing is recorded unless the host clicks **Start recording**. Everyone sees a banner, and the file
  saves to the host's own downloads. Nothing is uploaded.
- Chat, polls and Q&A live in memory and are gone when the meeting ends.
- Background effects run in the browser with the segmentation model shipped in the npm package
  (copied to `web/public/mediapipe` on install). Nothing is fetched from outside.
