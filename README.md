# yac meet (working name)

Browser video meetings for YAC: accounts, instant / scheduled / personal meetings, a lobby with camera and mic
preview, video calls through a media server on this Mac, screen share, a shared whiteboard, live captions,
recordings, chat, polls, Q&A, reactions, breakout rooms and full host controls. Local only: no remote,
nothing published, no outside media, TURN, STUN or analytics services (an optional relay runs on this Mac).

The feature set follows the two well-known meeting products (browser-first join flow and layout,
desktop-first host controls). Public, logged-out join pages were looked at with REA for structure only
(see `docs/spec.md`). The name, look, copy and code are our own, built on the shared Kasumi design system.

## Run it

```bash
npm install
npm run dev        # API + signalling 127.0.0.1:3141, media server 127.0.0.1:3144 (udp+tcp), app http://127.0.0.1:3140
```

Open http://127.0.0.1:3140, create an account, click **New meeting**, and open the link in a second tab or
browser. Guests join by link without an account; creating and scheduling meetings needs one.

Other devices on your Wi-Fi: browsers only allow the camera on localhost or HTTPS, so run

```bash
npm run dev:lan    # self-signed certificate in data/cert/, https://<this-mac-ip>:3140, media announced on the LAN address
```

and accept the certificate warning once on each device. This listens on your local network only.

Forgot a password? There is no email here, so the owner of this Mac resets it:

```bash
npm run reset-password -- someone@example.test   # prints a one-time password that must be changed at sign-in
```

### Built-in relay (opt-in)

If a device can't reach the media server directly (a VPN, a strict firewall), turn on the relay that runs
inside our own server:

```bash
npm run dev:relay                  # relay on udp 127.0.0.1:3478
MEET_TURN=1 npm run dev:lan        # relay on this Mac's LAN addresses too
```

The relay's login is random each time the server starts and is only given to people who joined a meeting.
Add `?relay=1` to a meeting link to force that browser to use only the relay. `MEET_TURN_PORT`,
`MEET_SFU_PORT` and `API_PORT` change the ports.

## Checks

```bash
npm test           # node:test: room rules, accounts, vault, API, hub, media-server signalling, recordings, relay, helpers
npm run lint       # eslint, including Kasumi's design-system guard
npm run build      # production build of the web app
npm run test:e2e   # Playwright, fake camera + mic only, 2 tabs at most: call, relay, recording, whiteboard, captions (installed Chrome)
```

## How it fits together

| Folder | What |
| --- | --- |
| `shared/room.js` | Every room rule: join, waiting room, roles and host controls, chat, polls, Q&A, breakouts, whiteboard, captions, reconnect grace, per-viewer snapshots |
| `server/app.js` | `node:http` API: accounts, meetings, recordings, calendar feed; Host allowlist, Origin + Sec-Fetch-Site checks, JSON-only writes |
| `server/accounts.js`, `vault.js` | scrypt passwords, lockout, 2-step codes, sessions (hashed tokens, 60-minute idle); AES-256-GCM sealed stores |
| `server/hub.js`, `sfu.js` | WebSocket hub (seats, resume, effects) and the mediasoup media server (one router per room / breakout) |
| `server/recordings.js` | Recordings stored on this Mac, each with its own key, deleted after 30 days |
| `web/src/lib/` | Socket with resume, media-server client (simulcast), devices + background blur (bundled model), on-device captions, recorder |
| `web/src/pages`, `components` | Home, sign-in, account, lobby, meeting, panels, whiteboard; Kasumi throughout; strings in `web/src/copy.js` |

Meetings hold up to 50 people. Each browser sends its video once to the media server, which forwards it to
everyone else in the room, at the quality each person's connection can take.

## Privacy

- Recording only starts when the host clicks it; everyone sees a banner. Signed-in hosts' recordings are
  saved encrypted on this Mac under **Recordings** and deleted after 30 days; a guest host's recording goes
  to their own downloads. Nothing is uploaded anywhere else.
- Captions use Chrome's on-device speech recognition: audio never leaves the computer. Chrome downloads its
  speech model once, only after you click **Download speech model**. Browsers that can't promise on-device
  recognition don't caption your voice at all.
- Accounts, sessions and meetings are encrypted at rest with a key in `data/keys/` (owner-only).
- Chat, polls, Q&A and the whiteboard live in memory and are gone when the meeting ends.
- Background effects run in the browser with the segmentation model shipped in the npm package.
