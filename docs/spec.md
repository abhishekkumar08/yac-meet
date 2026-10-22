# yac meet (working name) — design

A browser video-meeting product for YAC. Feature set modelled on the two well-known meeting products
(browser-first join flow and layout, desktop-first host controls), with our own name, look and code.
Local only: no remote, nothing published, no third-party media, TURN, STUN or analytics services.

Approved by the user on 2026-10-22: "build all of it", no v1/v2 split.

## Who and why

Anyone on this Mac or the same LAN starts or joins a call by link or code. The creator holds a host key
(kept in their browser) and runs the meeting. No accounts.

## Features

| Area | Behaviour |
| --- | --- |
| Home | New meeting (instant), join by code or link, schedule (title + start time, copy invite, `.ics` file), personal room, recent meetings (per browser) |
| Lobby | Camera/mic preview, camera/mic/speaker pickers, mic level meter, mute + video toggles, name + "remember my name", "Ask to join" when a waiting room is on, clear errors for bad code / locked / removed / ended |
| Meeting | Gallery and speaker views, pin, spotlight for everyone, hide self view, active-speaker ring, mute (Space = push to talk), camera, screen share, background blur / image backgrounds, noise suppression, reactions, raise hand (ordered), timer, connection dot, picture-in-picture, fullscreen, shortcuts, device settings mid-call |
| Panels | Chat (everyone + private), people (search, hands in order), polls (live results), Q&A (upvotes, answered), meeting info |
| Host / co-host | Waiting room (admit, deny, admit all), lock, mute all, ask to unmute (never force-unmute), stop video, remove (banned for this meeting), make / remove co-host, hand over host, rename, toggles: chat (all / host only / off), screen share (all / hosts), let participants unmute, end for all. Host leaves → earliest co-host, else earliest participant becomes host; the host-key holder reclaims host on rejoin |
| Breakout rooms | Host creates N rooms, auto or manual assignment, open, broadcast message, close with a 30 s countdown |
| Recording | Host only, local: everyone sees a "Recording" banner; the host's browser saves a `.webm` to its own disk. Never uploaded |
| Reconnect | Socket drops keep the seat for 30 s; the client resumes with its session token and restarts ICE |

## Added 2026-10-22 ("complete the not-done parts")

Local accounts (sign-in required to create meetings; owner is host), recordings saved encrypted on this
Mac, a private calendar feed, on-device live captions + transcript, a shared whiteboard, a mediasoup media
server replacing the mesh (rooms up to 50), and layout polish (1:1 floating self view, auto / tiled /
spotlight / sidebar, gallery pages, Activities panel).

## Still not in scope

Phone dial-in (needs a telephone carrier or provider: an outside service). Syncing with outside calendar
accounts (needs their sign-in): the private .ics feed and per-meeting .ics files cover calendar apps.

## Approach

- **Relay (added 2026-10-22 on request):** opt-in TURN inside our own server (`MEET_TURN=1`, node-turn, UDP
  3478), random per-boot credentials sent only in the join reply. For networks where direct paths fail.
- **Media (superseded 2026-10-22):** a mediasoup SFU on this Mac now carries media; the mesh below was v1.
- **Media: full mesh WebRTC.** Every browser sends straight to every other browser in the same room or
  breakout. Chosen over an SFU (mediasoup) because the user's rooms are small and an SFU adds a native
  worker and LAN IP config. `iceServers: []` by default: host candidates work on localhost and LAN.
- **Server-authoritative room state.** One pure module owns every rule (permissions, waiting room, host
  hand-over, breakouts, polls). The server applies actions and sends each client a full, per-viewer
  filtered snapshot after every change. Rooms are small, so snapshots beat diffs on simplicity.
- **Signalling over our own WebSocket** (`ws`), relayed only between admitted peers in the same breakout.
- **Persistence:** meetings (code, title, start time, host-key hash) in `data/meetings.json`. Live room
  state is in memory and dies with the meeting. Chat/polls are not stored after the meeting ends.
- **LAN:** browsers only allow the camera on localhost or HTTPS, so `npm run dev:lan` serves HTTPS with a
  self-signed certificate generated locally by `openssl`.

## Components

| Unit | Purpose | Depends on |
| --- | --- | --- |
| `shared/room.js` | Pure room rules: `createRoom`, `join`, `act`, `disconnect`, `expire`, `view` | nothing |
| `shared/codes.js` | Meeting code format + parsing from links | nothing |
| `server/` | HTTP API (meetings) + WebSocket hub (sessions, relay, grace timers) | `shared/` |
| `web/src/lib/` | Socket client with resume, mesh (perfect negotiation, ICE restart), media (devices, blur, screen), speaking detector, recorder | browser APIs |
| `web/src/` pages + components | Home, Lobby, Meeting UI on Kasumi | lib |

## Testing

- `node:test` over `shared/room.js`: join paths, waiting room, every host action's permission, host
  hand-over, reclaim, breakouts, polls, Q&A, chat privacy in `view`, reconnect grace.
- Server integration test with real WebSocket clients: create → join → admit → signal relay scope →
  drop + resume → remove + rejoin refused.
- Playwright (Chromium, fake media flags, 2 tabs, 1 worker): host creates, guest asks to join, host
  admits, both see each other's live video, chat arrives, host mutes the guest.

## Assumptions

- Clients are trusted to honour mute / stop-video (mesh has no server in the media path).
- One browser = one `clientId` (localStorage); bans use it, so a removed user who clears storage can
  ask to join again and lands in the waiting room if it is on.
