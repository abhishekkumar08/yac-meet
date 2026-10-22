# yac meet Implementation Plan

> Implement task by task with `test-driven-development`: failing test, minimal code, green, commit.

**Goal:** A local browser video-meeting app with the feature set in `docs/spec.md`.

**Architecture:** Pure room rules in `shared/room.js`, applied by a Node HTTP + WebSocket server that
pushes per-viewer snapshots. React client on Kasumi runs a WebRTC full mesh and uses the socket for
signalling and actions.

**Tech stack:** Node 22 (`node:http`, `node:test`, `node:crypto`), `ws`, React 18 + Vite + Tailwind via
Kasumi (`@kasumi/ui` as `file:../kasumi`), react-router-dom, lucide-react, `@mediapipe/selfie_segmentation`
(served locally), Playwright 1.61.1.

## Global constraints

- Local only: commit, never push, no remote, no tunnels, no outside STUN/TURN/media/analytics.
- No Zoom / Google Meet names, logos or trademarks anywhere in code, copy or assets.
- Ports: web 3140, signal/API 3141; e2e 3142 / 3143.
- Never record or store media unless the host clicks Record; recordings stay on the host's disk.
- Automated tests use Chrome fake media flags only; at most 2 tabs; one test run at a time.
- Kasumi: product-neutral additions only, extend never rename, commit separately in the kasumi repo.
- UI strings live in `web/src/copy.js`; Kasumi lint guard on (no raw button/input/select/textarea).

## File map

| File | Responsibility |
| --- | --- |
| `shared/codes.js` | `newCode()`, `parseCode(input)` (code or link → code or null) |
| `shared/room.js` | room rules; see Task 2 interfaces |
| `server/store.js` | meetings JSON store: `createMeeting`, `getMeeting`, `listMeetings`, `checkHostKey` |
| `server/hub.js` | sessions, room registry, message routing, grace timers |
| `server/app.js` | HTTP routes + WebSocket upgrade; `startServer({ port, dataDir, https })` |
| `server/index.js` | env → `startServer` |
| `web/src/lib/socket.js` | `connectRoom()` with auto-reconnect + resume |
| `web/src/lib/mesh.js` | `createMesh()` peer connections, perfect negotiation, ICE restart |
| `web/src/lib/media.js` | devices, local stream, track switching, screen share, background effects |
| `web/src/lib/speaking.js` | audio-level detector → active speaker |
| `web/src/lib/recorder.js` | canvas + audio mix → MediaRecorder → `.webm` save |
| `web/src/lib/meeting.jsx` | `MeetingProvider` tying socket, mesh, media, state together |
| `web/src/pages/*` | Home, Lobby, Meeting, Gone (ended / removed / bad code) |
| `web/src/components/*` | VideoTile, Stage (gallery / speaker), ControlBar, panels, overlays |

## Task 1: Scaffold + codes

Files: `package.json`, configs (vite, tailwind, postcss, eslint, playwright), `shared/codes.js`,
`test/codes.test.js`, `.gitignore`, `README.md`.

Interfaces: `newCode(): string` (`/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/`), `parseCode(s): string|null`.

Tests: generated codes match the pattern and differ; `parseCode` accepts bare code, upper case, code
without dashes, full `http://host:3140/abc-defg-hij` link, rejects junk.

## Task 2: Room rules (`shared/room.js`)

Interfaces:

- `createRoom({ code, title, hostKeyHash }) → room`
- `join(room, { clientId, name, isHostKey, sessionId }, now) → { status: 'in'|'waiting', participant } | { error: 'ended'|'locked'|'removed'|'full' }`
- `act(room, actorId, action, now) → { effects: Effect[] } | { error: 'forbidden'|'invalid'|'not_found' }`
- `disconnect(room, id, now)`, `reconnect(room, id)`, `leave(room, id, now) → { effects }`
- `view(room, viewerId) → plain object` (no hostKeyHash, private chat filtered, waiting list only for hosts,
  poll results as counts + `myVote`)
- Effects: `{ type: 'kick', id, reason }`, `{ type: 'event', to: 'all'|id[], event }`, `{ type: 'end' }`

Actions: `media {audio, video}`, `hand {up}`, `react {emoji}`, `screen {streamId|null}`, `chat {text, to?}`,
`rename {id, name}`, `admit {id|'all'}`, `deny {id}`, `muteAll`, `askUnmute {id}`, `stopVideo {id}`,
`remove {id}`, `role {id, role:'cohost'|'guest'}`, `transferHost {id}`, `settings {...}`, `lock {on}`,
`end`, `spotlight {id|null}`, `poll.create {question, options}`, `poll.vote {pollId, option}`,
`poll.close {pollId}`, `qa.ask {text}`, `qa.upvote {qid}`, `qa.answer {qid}`, `breakout.create {count}`,
`breakout.assign {id, roomId|null}`, `breakout.auto`, `breakout.open`, `breakout.broadcast {text}`,
`breakout.close`, `breakout.join {roomId}` (only when self-select is on), `record {on}`.

Tests (one `describe` each): first join with host key is host; waiting room puts guests in waiting and
hosts bypass; locked refuses new guests but not the host key; removed clientId refused; admit / deny /
admit all; every host action returns `forbidden` for a guest and works for a co-host except
`transferHost`, `end`, `role`; muteAll mutes everyone but hosts; askUnmute emits an event to that person
only and does not change state; participants cannot unmute while `allowUnmute` is false; host leave
hands host to earliest co-host, else earliest participant; host-key rejoin reclaims host and demotes the
stand-in to co-host; chat off / host-only; private chat visible only to the two people; poll vote
replaces an earlier vote and is refused after close; Q&A upvote toggles; breakout auto spreads people
evenly; breakout close sets a deadline and `expire` at the deadline moves everyone back; screen share
refused when another person shares or setting is hosts-only; hand queue order; end kicks everyone;
disconnect keeps the seat and `expire` after 30 s removes it.

## Task 3: Meetings store + HTTP API

Files: `server/store.js`, `server/app.js` (HTTP part), `test/api.test.js`.

Routes: `POST /api/meetings {title?, startsAt?}` → `{ code, hostKey, title, startsAt }`;
`GET /api/meetings/:code` → `{ code, title, startsAt, live, count }` or 404;
`GET /api/meetings?codes=a,b` → scheduled list; `GET /api/health`.

Tests: create returns a valid code and a host key that is stored only as a sha256 hash; get unknown → 404;
store survives restart (re-open from same dir); body over 4 KB → 413; title trimmed to 120 chars.

## Task 4: WebSocket hub

Files: `server/hub.js`, `server/app.js` (upgrade), `test/hub.test.js` (real `ws` clients on port 0).

Protocol (JSON): client `join {code, clientId, name, hostKey?, session?}`, `act {action}`,
`signal {to, data}`, `leave`; server `joined {you, session}`, `waiting`, `state {room}`, `signal {from, data}`,
`event {...}`, `kicked {reason}`, `error {code}`.

Tests: host + guest join, waiting → admit → both get `state` with two people; signal relayed to an admitted
peer in the same breakout and dropped for a waiting peer or another breakout; socket close then resume with
the session within grace keeps the same participant id; after grace the participant is gone; removed guest
gets `kicked` and a re-join gets `error removed`; malformed JSON and oversize frames (> 64 KB) are ignored
and do not crash the hub.

## Task 5: Client libs

Files: `web/src/lib/socket.js`, `mesh.js`, `media.js`, `speaking.js`, `recorder.js`.
Browser-only; covered by the Playwright test. Pure helpers (backoff schedule, gallery grid sizing) get unit
tests in `test/client-helpers.test.js`.

## Task 6: Kasumi additions (only if needed)

Check Kasumi for what the meeting UI needs (toggle `IconButton pressed`, `Popover`, `Menu`, `Tooltip`,
`Modal`, `Tabs`, `Switch`, `SelectMenu`, `Avatar`, `Badge`). Add only product-neutral pieces that are
missing, in the kasumi repo, with its own commit and `npm run check` green.

## Task 7: Pages and components

Home, Lobby, Meeting (Stage, ControlBar, panels: People, Chat, Polls, Q&A, Info, Breakouts, Host settings),
overlays (reactions, recording banner, waiting toast, breakout countdown), Gone page. Dark meeting canvas,
Kasumi components throughout.

## Task 8: Two-participant browser test

Files: `e2e/meeting.spec.js`, `playwright.config.js`. Chromium launched with
`--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`; one browser, two contexts (host, guest).
Flow: host creates meeting and turns on waiting room → guest opens link, sets name, asks to join → host
admits → both pages show two tiles and the remote `<video>` has `videoWidth > 0` → guest sends chat, host
sees it → host mutes guest, guest's mic button shows muted → host ends meeting, guest sees "meeting ended".

## Task 9: LAN mode, README, polish

`scripts/cert.js` (openssl self-signed into `data/cert/`), `npm run dev:lan`, README run table, simplify
pass, lint, build, full test run, commit.

## GSTACK REVIEW REPORT

Lean `plan-eng-review` pass, 2026-10-22. Scope fixed by the user ("build all of it"); the >8-files complexity
gate is acknowledged and not re-argued.

Step 0: nothing in the YAC repos already does signalling or WebRTC; reuse yac-stays' scaffold (Vite +
Kasumi `file:` link, eslint guard, node:test, Playwright 1.61.1). Built-ins used over libraries: `node:http`,
`node:crypto`, `node:test`, browser `RTCPeerConnection` / `MediaRecorder` / `requestPictureInPicture`.

| # | Section | Finding | Resolution (folded into the build) |
| --- | --- | --- | --- |
| 1 | Architecture | Mesh must follow breakouts and admissions without hand-written move logic | Client mesh is declarative: on every snapshot, wanted peers = admitted + connected + same breakout; connect missing, close extra |
| 2 | Architecture | A socket drop does not kill P2P media | On resume, keep peer connections; ICE restart only when a connection reports `failed` |
| 3 | Architecture | Who sends the offer | Perfect negotiation; `polite = myId > peerId`; screen share adds a track and renegotiates; screen identified by `participant.screen = stream.id` |
| 4 | Security | Any page in the browser could open our WebSocket | Server checks `Origin` against its own host list; frames > 64 KB dropped; name ≤ 40, chat ≤ 2000, poll ≤ 10 options, reactions ≤ 5/s per person |
| 5 | Security | Host key exposure | Only a sha256 hash is stored; `view()` never includes it; tests assert it |
| 6 | Code quality | `shared/room.js` may sprawl | One file with sections per area; split into `shared/room/` only past ~700 lines |
| 7 | Tests | Missing cases | Waiting participants can't act / chat / signal; `transferHost` to a waiting or unknown id → invalid; remove self → invalid; join after end → ended; empty room is dropped from the hub after grace |
| 8 | Performance | Mesh uplink grows with each peer | Cap each video sender's `maxBitrate` by peer count (1.5 Mbps alone → 400 kbps at 6+); blur runs only when on; speaking detection stays local (never sent over the socket) |

VERDICT: approved to build with the resolutions above.

NO UNRESOLVED DECISIONS
