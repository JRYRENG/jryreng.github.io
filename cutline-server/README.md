# CUTLINE room relay (V12)
Run from the JRYRENG repository root with Node 20+:
```
node cutline-server/relay.mjs
```
Open http://localhost:8080/apps/cutline/ on two browser sessions. Create Room → Copy Invite Link → friend pastes link into Join or opens it directly. The room starts automatically after joining. A room holds two players and relays existing host-authoritative simulation messages (not a dedicated simulation server). No account or manual SDP exchange on this service. Deploy the Node process on a host that supports long-lived SSE and HTTPS; serve the game from that same endpoint. Set PORT as required. The current GitHub Pages version cannot run this process and uses the existing direct-peer mode with copyable links and a reply exchange. Do not advertise a hosted relay before verifying the HTTPS endpoint. Use a reverse proxy with streaming buffering disabled and no query-string token logging. In-memory rooms are ephemeral, no persistent accounts or reconnect. A private room code is not public access security; share only with trusted friends. No server hosting configured by this patch.

Police are selected from normal generated traffic and react to a qualifying clean cut within the game's simplified patrol awareness event. Police lights, pursuit HUD, synthesized siren, timeout and capture are implemented; two-driver simulation shares target identity. Police behavior is fictional arcade mechanics. Existing multiplayer remains two-player with ghost rivals (no player/player contact).

Checks: module syntax, deterministic simulation (clean cut triggers a patrol, movement, timeout, two driver tick synchronization), two separate HTTP clients for create/join, room capacity, message relay, invalid token, leave. Browser end-to-end could not run in the patch environment because its Chromium binary was missing. Public internet online play remains unverified. 

V12: police signal/yield behavior, side-by-side contact behavior via game collision physics, 230 km/h cap, and drivable cross streets plus a parallel two-lane city road. Fixed-step tests cover yielding, pursuit target and speed cap and city road bounds; no browser end-to-end verification.
