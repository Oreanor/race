# Multiplayer

Everybody drives in the same world: the world comes from the same map tiles for
every player, so only the players' cars travel over the network. No accounts: a
player types any name (or keeps the default one) and drives.

## Running it

```
npm run dev          # the game (Next.js) on :3000 — or: npm run build && npm start
npm run server       # the front door on :3001: the game + multiplayer at /mp
```

Open **http://localhost:3001**. Port 3001 serves everything: it passes the game
through from Next.js (hot reload included) and carries the multiplayer socket on
`/mp`, so one address is all a tunnel needs.

## Playing over the internet: a tunnel to port 3001

Any tunnel that passes websockets works, for example:

```
cloudflared tunnel --url http://localhost:3001     # gives https://<random>.trycloudflare.com
ngrok http 3001                                    # gives https://<random>.ngrok-free.app
```

Send the address to the others. The game connects to `wss://<that address>/mp` by itself.

- For playing through a tunnel, `npm run build && npm start` is much faster to load than
  `npm run dev`. The dev server accepts the usual tunnel domains (`next.config.ts`,
  `allowedDevOrigins`); add yours there if it is another one, then restart `npm run dev`.
- Opened straight from `http://<host>:3000` (no tunnel), the game looks for the relay at
  `ws://<host>:3001/mp`. `NEXT_PUBLIC_MP_URL` overrides the address.
- Environment: `MP_PORT` (default 3001), `MP_NEXT_PORT` / `MP_NEXT_HOST` (default 127.0.0.1:3000).

## What is shared

- name, car, position, altitude, heading, speed and the body's lean, 10 times a second;
  remote cars are played back ~0.16 s behind and glide between updates;
- chat: **Enter** opens the line, Enter sends, Escape closes; lines fade after 15 s;
- "on a mission": while busy, a player shows as parked at the marker where the mission
  began, labelled "on a mission"; what they fight there (raiders, a battle's units and
  fighters, the UFO) goes out with their traffic, so the others see it and can join in;
- a player who closes the tab disappears at once; a silent one after 15 s.

## One world for everybody

Every player sees the same city, except two things each keeps for themself: the architecture
style and the time of day (and the season that goes with the date).

- **Missions**: online, the pins come from the map tiles themselves (`m:<kind>:<tile>:<slot>`),
  the same for everybody. Starting one asks the server first; the first to ask gets it and the
  pin goes from everybody's map. When it is over (won or lost) its spot rests 90 s and then the
  pin is back for all; a mission never started after all, or its player gone, frees it as well
  (a claim nobody reports on frees itself after 20 min). Offline the client takes them itself.
- **Trains** run on the server, on the track the players send it from their tiles (each piece
  once, all of it again every minute). Each page gets the cars within 2.4 km ten times a
  second, stamped with the server's clock, and draws them 0.16 s behind between two packets,
  as it does the players: a train is at the same spot on every screen. Pushing, pulling,
  blasting, setting fire to or dousing a car goes to the server, which checks the reach and
  tells everybody. In the menu and alone the page runs its own trains.
- **What is done to the world** (`src/net/worldDamage.ts`): bullet holes and soot, shelter
  glass, charred trees, props knocked over, windows on fire (and the fire-call house, told
  again each minute while it burns) go to everybody within 2 km, and the server keeps them
  5 min for whoever comes by later; online nothing stands up again sooner. The shots (tracers,
  lasers, flames) and the bursts of rockets and fireballs are shown and heard by the others
  at once and not kept. Sizes, turns and the way a fence panel falls are seeded by the place
  or the prop (`world3d/map/sharedRandom.ts`), not drawn by chance, so they come out alike.
- **Clouds** are not sent at all: each page works them out from the place and the clock
  (`world3d/map/clouds.ts`), the cover from the server's one answer for the area
  (`/api/weather`), so the same ones stand over everybody. Turning the time of day moves
  one's own clouds on a little; back at the real time they are the common ones again.
- Not shared: coins (each player's own reward), the restore of a prop or pane long after it
  fell (each page stands it up again once it has been out of sight a while).

Cars bump into each other: each client pushes only its own car away (the other side does
the same on its screen), so nobody's physics runs on the server.

At night other players' cars carry a soft beam of light ahead of them.

## Server protection

- protocol version in the hello (`NET_VERSION`): an outdated tab is told to reload;
- at most `MP_MAX_PLAYERS` (100) connections, 8 per address;
- 60 messages a second per client (the rest dropped), past 120 the client is cut off;
  32 KB per message (a traffic message is cut to fit before it goes);
- chat: one line per 0.7 s, 160 characters, plain text; renames once a second;
- pings every 10 s drop dead connections.

Through a tunnel, prefer `npm run build && npm start` to `npm run dev`: the dev server
exposes development endpoints and loads far slower.

## The public copy on Vercel follows the home server

The site on Vercel always works on its own (single player with bots). While the home
server is up, its front page sends players to it, so everybody plays together.

On Vercel (project settings → environment variables), then redeploy:

- `NEXT_PUBLIC_FOLLOW_TUNNEL=1` — the front page looks for the home server;
- `TUNNEL_SECRET=<any long random string>` — only the home server may change the address;
- storage: Vercel Marketplace → **Upstash Redis** (free), connected to the project; it
  sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.

At home, a file `.env.tunnel` next to `package.json` (it is git-ignored):

```
MP_PUBLISH_URL=https://<your-site>.vercel.app
MP_TUNNEL_SECRET=<the same string as TUNNEL_SECRET>
```

Then `npm run build && npm start` (the game on :3000) and `npm run server:tunnel`: it starts
the front door on :3001, opens a fresh Cloudflare quick tunnel (`cloudflared` must be
installed; `CLOUDFLARED` may give its path), and tells the site the new address. Ctrl+C
takes the address back. The site checks `<tunnel>/health` before sending anyone there, so a
server that died without saying goodbye is simply skipped.

Settings show the server's state: online with the number of players, not running, or
online play off (`NEXT_PUBLIC_MP_URL=off`).

## Shooting each other, and shared traffic

- A bullet that hits another player's car goes to the server, which checks it (at most 25
  hits a second, the shooter within 250 m, nobody on a mission) and passes it to that
  player: their health drops by 15 of 1000; at zero their car blows up, stops and comes back
  with full health, and everybody reads "X blew up Y". The server believes a "down" only
  from a player who was hit by that shooter in the last 5 s.
- Light traffic (`src/game/net/SharedTraffic.ts`): among players within 1.5 km of each other,
  the one who joined first drives two cars going about their business 160–520 m around and
  sends them out like players. The others see them as targets; their hits go to that player,
  who keeps the cars' health. A wreck is replaced after 10 s. Playing alone, you drive your own.
