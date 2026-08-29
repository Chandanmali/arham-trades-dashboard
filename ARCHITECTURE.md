# Architecture Note — Trades Dashboard

## The two constraints that drive every decision

1. A full pull from BSE takes **up to 15 minutes**.
2. The network **kills any HTTP connection held open longer than 30 seconds**.

Those two facts rule out the "obvious" designs:

- A single long-lived `GET /getTrades` call → killed at 30s, long before 15 minutes.
- The dashboard holding open a request and waiting for the full pull → same problem, twice over.
- The dashboard polling `GET /api/trades` every few seconds → technically works, but the brief
  explicitly rules out a polling loop, and it means every open tab hammers the server on an interval
  it doesn't need.

## Diagram

```
┌─────────────────┐        short, bounded requests        ┌──────────────────┐
│   Mock BSE API   │ <───────────(<< 30s each)───────────  │  Backend Puller  │
│  GET /getTrades  │ ────────────────────────────────────> │   (Node/Express) │
│  (cursor+limit)  │        one page of trades at a time    │                  │
└─────────────────┘                                         │  in-memory store │
                                                              │  of trades so    │
                                                              │  far + pull state│
                                                              └────────┬─────────┘
                                                                       │
                                                          WebSocket push (ws://.../ws)
                                                        1. on connect → instant snapshot
                                                        2. on each page  → trades:new
                                                        3. on finish     → pull:complete
                                                        4. ping/pong every 20s (keepalive)
                                                                       │
                                                                       ▼
                                                          ┌──────────────────────┐
                                                          │   Trades Dashboard    │
                                                          │  (static HTML/JS)     │
                                                          │  renders instantly,   │
                                                          │  rows arrive live     │
                                                          └──────────────────────┘
```

## Why this design

**Turn the 15-minute pull into many sub-30-second pulls.**
The mock API is cursor-paginated (`?cursor=0&limit=100`). The backend fetches one page,
gets a response in a couple of seconds, immediately fetches the next page, and so on until
`hasMore` is `false`. No single HTTP request the backend makes is ever close to the 30-second
limit — the *cumulative* pull can take 15 minutes, but no individual connection does. This is
backend-to-backend chunking, not a user-facing polling loop.

**Push, don't poll, from backend to browser.**
The backend keeps every trade it has pulled so far in memory, plus the current pull status.
A dashboard tab talks to the backend over a single WebSocket (`ws://host:5000/ws`):

- **On connect**, the backend immediately sends a `snapshot` message with every trade pulled
  so far (which could be 0, all of them, or anything in between) — this is why the dashboard
  "opens instantly, showing trades already pulled, even while a pull is in progress."
- **As each new page** comes back from the mock API, the backend broadcasts a `trades:new`
  message with just that batch to every connected dashboard. The browser appends the rows —
  no refresh, no `setInterval`, no re-fetching data it already has.
- **On completion**, a `pull:complete` message updates the status bar.

This is genuinely event-driven: the server pushes exactly when there's something new to say,
and says nothing otherwise. The client never asks "is there anything new yet?" — the "no
polling loop" requirement is about that client-side asking behavior, and there isn't any.

**Keeping the WebSocket itself alive.**
The same network that kills idle HTTP connections at 30s could just as easily kill an idle
WebSocket. The backend sends a WebSocket `ping` frame every 20 seconds; if a client doesn't
respond with a `pong`, it's dropped and cleaned up. This is a standard keepalive heartbeat, not
a data poll — no application data is requested or re-sent, it just tells any middlebox in
between "this connection is still in use." The browser's `WebSocket` also auto-reconnects with
backoff if it ever does get dropped (e.g. a server restart), so the dashboard recovers on its
own rather than requiring a manual refresh.

**No cronjob / scheduler.**
The pull is a single async loop kicked off when the backend boots (and re-triggerable via
`POST /api/pull/start`). It isn't scheduled on an interval — it runs once, pushes data as it
goes, and finishes. There's nothing polling the mock API on a timer either.

## Trade-offs / what a production version would add

- **Persistence**: trades currently live in memory and reset if the backend restarts. A real
  system would write pulled trades to a database and have the WebSocket snapshot come from
  there, so a restart doesn't lose the blotter.
- **Multiple pulls / backpressure**: only one pull runs at a time (`pullInFlight` guard). A
  production system might queue pulls or run them per-symbol/per-client in parallel, each
  still respecting the 30s-per-request ceiling.
- **Auth & multi-tenant filtering**: everything here is broadcast to every connected client;
  a real desk would scope trades by user/permission before pushing.
- **Horizontal scaling**: with more than one backend instance, broadcasting would need to go
  through a shared pub/sub (Redis, etc.) so a trade pulled by instance A reaches a dashboard
  connected to instance B.
