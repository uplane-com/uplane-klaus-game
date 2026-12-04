# uplane-klaus-game — Agent Office

A live, game-like 3D view of our AI agents at work (three.js). Agents arrive by
car, bus, bike, scooter or helicopter, walk to their desk, work, visit the
library/server room/Creative Studio for tool calls, hand work to each other, hold meetings,
take coffee breaks and leave again. An incident on the status page turns on
office-wide red alert beacons.

The office shows live data from the office API only; without it the office stays empty.
`?demo` adds simulated Uplane agents (ads, landing pages, API work, client reports) on top of the real
data so there are always at least 50 characters; they only exist in that browser and go home as real
agents arrive.
Lighting follows the real sun over San Francisco (day, golden hour, dusk, night); preview any
SF time with `?time=21:30`.

From December 1 to January 6 (SF date) the office is decorated for Christmas: a tree in the lobby
whose pile of presents grows by one for every 100 tasks finished that day (counted by each screen,
reset at midnight), string lights on the walls that glow after dark, Santa hats, elf hats and antlers,
a reindeer robot, finished assets carried out as wrapped presents and a countdown next to the clock.
Light snow falls, and snow lies on the rooftops, the office's outer walls, the plaza and the pavements (the streets are cleared). Cars carry a tree on the roof or wear antlers and a red
nose or a wreath, buses have lights along the roof, and now and then a cable car decked out for the holidays
drives by. Santa's sleigh brings the guests who would otherwise come by air taxi; in TV mode the camera goes
to watch it land (at most every five minutes).
Screens switch on their own when the season starts or ends. `?xmas` forces the decorations on, `?xmas=off`
turns them off, `?presents=40` previews a pile of that size and `?santa` sends the sleigh right away.

TV / signage players: add `?quality=low` (weak sticks like Fire TV: native res, static shadows, 30 fps) or `?quality=medium`; `?debug` shows
GPU, fps, draw calls, memory and the last error. In `?kiosk` mode the page reloads itself after a crash.

```sh
pnpm install
pnpm dev        # http://localhost:5173/?api=http://localhost:8080&key=<read key>
pnpm build
```

Monorepo:

| Package | What |
| --- | --- |
| `apps/office` | three.js visualisation (Vite) |
| `apps/api` | Hono API on Node: ingest, snapshot, live stream (SSE), Neon Postgres |
| `packages/events` | Event schemas (zod), roles and the agent SDK (`OfficeClient`) |

Controls: drag to pan, right-drag to rotate, scroll to zoom, click an agent to
inspect it (`F` follows, `Esc` closes).

## Architecture

```
AgentEventSource ──events──▶ AgentStore ──▶ Director ──▶ Body (crowd + animation)
 (office API)           (pure data)    (decides where    │
                                             agents go)        ▼
                                           TransportSystem   three.js scene / HUD
```

| Path | What |
| --- | --- |
| `packages/events/src/schema.ts` | **Event contract** (`agent.started`, `agent.activity`, `agent.handoff`, `system.status`, …). A real backend only needs to produce these. |
| `apps/office/src/sim/store.ts` | Agent records built purely from events. |
| `apps/office/src/sim/director.ts` | Maps agent state to behaviour: desks, tool trips, handoffs, meetings, breaks, arrivals/departures. |
| `apps/office/src/sim/body.ts` | Movement via Detour crowd (pathfinding + avoidance), sitting, fading. |
| `apps/office/src/sim/transport.ts` | Street traffic: drop-offs/pick-ups, bike rack, helicopter. |
| `apps/office/src/nav/navigation.ts` | Recast navmesh + crowd (`recast-navigation`). |
| `apps/office/src/config/office.ts` | Floor plan (rooms, doors). Room contents are generated from the room kind. |
| `packages/events/src/roles.ts` | Roles, departments, pipelines, tool → room mapping. |
| `apps/office/src/world/layout.ts` | Turns the config into walls, furniture, seats, spots, obstacles. |
| `apps/office/src/render/*` | Office, characters (per-agent variety), vehicles, overlays, alarms. |
| `apps/office/src/ui/hud.ts` | HUD in Uplane style. |

## Backend (apps/api)

```
agents ──(SDK) POST /v1/events──▶ API ──▶ Neon Postgres (events log + agents/system_status state)
TVs ◀── GET /v1/snapshot + GET /v1/stream (SSE) ──┘   (NOTIFY wakes the stream, 2s poll as safety net)
```

| Endpoint | Scope | |
| --- | --- | --- |
| `POST /v1/events` | write | Batch of events (max 500). Idempotent per event `id`. |
| `GET /v1/snapshot` | read | Active agents + system status + `cursor`. |
| `GET /v1/stream?after=<cursor>` | read | Server-Sent Events; resumes with `Last-Event-ID`. |
| `GET /v1/events?from&to&agentId` | read | History for replays / analysis. |
| `GET /health` | – | Liveness + current cursor. |

Keys are sent as `Authorization: Bearer <key>` (or `?key=` for TV URLs). Agents that
send nothing for `STALE_AFTER_SECONDS` are marked stopped automatically.

### Sending events from an agent

```ts
import { OfficeClient } from '@office/events';

const office = new OfficeClient({ url: 'https://uplane-klaus-game.fly.dev', apiKey: process.env.OFFICE_KEY! });
const me = office.agent({ id: runId, name: 'Mia', role: 'codegen' });
me.started();
me.task({ id: 'task-1', title: 'Fix login redirect', pipeline: 'code', stage: 'codegen' });
me.thinking();
me.tool('ci');            // creative: brainstorm, moodboard, photo_shoot, video_edit, image_gen; media: podcast, broadcast
me.handoff('agent-17', { id: 'task-1', title: 'Fix login redirect' });
me.completed('task-1', { imageUrl: 'https://cdn.uplane.com/…/ad.png', title: 'Meta ad · Summer sale' }); // asset optional
me.stopped('done');
await office.close(); // flush on shutdown
```

Long idle periods: call `me.heartbeat()` every few minutes so the agent isn't timed out.

What a task produced goes on `agent.task_completed` as `asset` (`imageUrl`, optional `title`): on its way out the
character carries the picture on a balloon. The TV loads `imageUrl` itself, so it must be `https` and its host must
send CORS headers (`Access-Control-Allow-Origin`, e.g. `*` as on `cdn.uplane.com`); a thumbnail loads fastest.
A picture that cannot load leaves only the title on the balloon.

Calling `me.started()` again for an agent that is still in the office only refreshes its name and role:
it keeps its desk, task and activity. An agent that is announced again on its way out turns back, or,
when its ride is already on the way, comes back with the next one.

### Uplane agent chats

The Uplane backend (`uplane-app`, with `OFFICE_URL` and `OFFICE_WRITE_KEY` set) sends every chat with the
Uplane agent, from the app or through its connector (Uplane CLI, ChatGPT, Claude), as one character in the
Comms room: role `uplane`, agent id `chat-<conversationId>`. Each message is one task. Between messages
the character waits (often in the coffee lounge), and it goes home 10 minutes after the last message
(`ttlSeconds` on its last activity). The events carry the brand or workspace name and where the message
came from, never chat text. Scheduled messages are not sent.

### GitHub Actions as characters

`POST /v1/github` takes the org webhook (events `workflow_job` and `deployment_status`,
content type JSON, secret = `GITHUB_WEBHOOK_SECRET`). Every job becomes a character:
checks work in the Testing room, jobs named deploy/release/publish and GitHub deployments go to
the server room. Success → the character leaves; failure → red ❗ ("needs a human") for 2 minutes,
then it leaves. Deployments created by an Actions job are shown via that job only.
Staging/preview deploys are hidden (environment, or deploy job/workflow/branch names containing
staging, stage, stg, preview, dev, develop, development, qa or sandbox; override with `GITHUB_HIDDEN_ENVIRONMENTS`).

```sh
fly secrets set GITHUB_WEBHOOK_SECRET=$(openssl rand -hex 32)
gh api orgs/<org>/hooks -f name=web -F active=true -f 'events[]=workflow_job' -f 'events[]=deployment_status' \
  -f config[url]=https://uplane-klaus-game.fly.dev/v1/github -f config[content_type]=json -f config[secret]=<same secret>
```

Agents can also set `ttlSeconds` on `agent.started` / `agent.activity`: they are stopped automatically
if nothing else arrives in time (instead of the default silence timeout).

### Status page → red alert

With `STATUS_PAGE_URL` set (in `fly.toml`: `https://status.uplane.com`), the API reads the Better Stack status page
(`<page>/index.json`) every 30 seconds and turns every change into a `system.status` event. A monitor in downtime
or degraded turns on the red alert: beacons, smoke from the server racks, the TV camera cuts to the server room, and
the incident banner names what is affected ("Backend down", or the title of an incident written up on the status
page). Planned maintenance raises no alarm. While the status page cannot be read, the office keeps the last state.
The status page is then the only source of the system status: a `system.status` sent by an agent is replaced at the
next check.

### Linear ticket wall

The Linear room shows a cork board with the workspace's tickets (Todo / In progress / In review / Done
in the last 24h), fed by a Linear webhook: Linear → Settings → API → Webhooks → new webhook with URL
`https://uplane-klaus-game.fly.dev/v1/linear`, resource type **Issues**, all public teams; put its
signing secret into `LINEAR_WEBHOOK_SECRET`. Optional `LINEAR_API_KEY` loads the currently open tickets
on boot (otherwise the board fills as tickets change).

### Local development

```sh
cp apps/api/.env.example apps/api/.env      # point DATABASE_URL at Neon or a local Postgres
pnpm --filter @office/api migrate
pnpm --filter @office/api keys create agents write
pnpm --filter @office/api keys create tv read
pnpm dev:api                                 # :8080
# open http://localhost:5173/?api=http://localhost:8080&key=<read key>
```

### Deploy to Fly.io

```sh
fly launch --no-deploy --copy-config
fly secrets set DATABASE_URL='<neon pooled url>' DATABASE_URL_UNPOOLED='<neon direct url>'
fly deploy
fly ssh console -C "node_modules/.bin/tsx scripts/keys.ts create tv read"
```

The API serves the visualisation too, so a TV only needs
`https://uplane-klaus-game.fly.dev/?key=<read key>&kiosk`.

## Assets

- Characters, furniture, cars: [Kenney](https://kenney.nl) (CC0) — see license files in `apps/office/public/models/*`.
- Uplane logo and fonts belong to Uplane; fonts are loaded from uplane.com.
