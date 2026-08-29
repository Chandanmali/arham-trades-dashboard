# ARHAM Trades Dashboard

A trade blotter that pulls data from a slow exchange API (up to 15 minutes for a full pull,
30-second connection limit) and shows trades on a dashboard live, as they're pulled — no page
refresh, no client-side polling, no cronjob.

See `ARCHITECTURE.md` for the design and the reasoning behind it.

## Project layout

```
mock-api/    Mock BSE Exchange API — GET /getTrades, paginated + delayed
backend/     Pulls the mock API in short chunks, pushes updates over WebSocket
frontend/    Static dashboard (no build step) — connects over WebSocket
```

## Requirements

- Node.js 18+ (uses the built-in `fetch`; developed on Node 22)
- npm

## 1. Run the mock BSE API

```bash
cd mock-api
npm install
npm start
```

Runs on **http://localhost:4000**.

By default it seeds 4,000 trades and paces itself so a full pull (paging through everything)
takes roughly 15 minutes, while every individual request stays well under 30 seconds. You can
override this for a fast local demo:

```bash
# Finishes a full pull in a few seconds instead of ~15 minutes
TOTAL_TRADES=300 PAGE_SIZE=50 PAGE_DELAY_MS=200 npm start
```

Environment variables:

| Variable                | Default        | Meaning                                                   |
|--------------------------|----------------|------------------------------------------------------------|
| `PORT`                   | `4000`         | Port to listen on                                          |
| `TOTAL_TRADES`           | `4000`         | Number of seeded trade records                             |
| `PAGE_SIZE`              | `100`          | Default page size for `/getTrades`                         |
| `FULL_PULL_DURATION_MS`  | `900000` (15m) | Target total time for a full pull, used to derive delay/page |
| `PAGE_DELAY_MS`          | *(derived)*    | Override: fixed delay per page, skips the derived calculation |

## 2. Run the backend (puller + WebSocket)

In a second terminal:

```bash
cd backend
npm install
npm start
```

Runs on **http://localhost:5000**, with the WebSocket endpoint at `ws://localhost:5000/ws`.
It starts pulling from the mock API automatically as soon as it boots.

Environment variables:

| Variable          | Default                   | Meaning                                  |
|-------------------|----------------------------|-------------------------------------------|
| `PORT`             | `5000`                    | Port to listen on                         |
| `MOCK_API_URL`     | `http://localhost:4000`   | Base URL of the mock BSE API               |
| `PULL_PAGE_LIMIT`  | `100`                     | Page size requested from `/getTrades`     |

REST endpoints (mainly for debugging — the dashboard itself uses the WebSocket):

- `GET /api/trades` — current snapshot + pull status as JSON
- `POST /api/pull/start` — kick off a fresh pull (clears the in-memory store first)

## 3. Open the dashboard

Just open `frontend/index.html` directly in a browser, or serve it statically:

```bash
cd frontend
python3 -m http.server 8080
# then visit http://localhost:8080
```

The dashboard connects to `ws://localhost:5000/ws` by default. To point it at a different
backend host, open it with a query param:

```
index.html?backend=ws://your-host:5000/ws
```

## Trying it end-to-end

1. Start the mock API with fast settings: `TOTAL_TRADES=300 PAGE_SIZE=50 PAGE_DELAY_MS=200 npm start`
2. Start the backend.
3. Open the dashboard — it should show trades filling in within a few seconds as the backend
   pages through the mock API, with the progress bar and trade count updating live.
4. Trigger another pull while the dashboard is open (`curl -X POST http://localhost:5000/api/pull/start`)
   and watch new rows flash in at the top of the table with no refresh.
5. To see the real ~15-minute-scale behavior, restart the mock API without the env overrides
   (just `npm start`) and restart the backend — a full pull will take roughly 15 minutes,
   still without any single request approaching the 30-second limit.

## Video walkthrough

Not included in this repo — record a short screen capture showing: the dashboard opening
instantly, a pull in progress with trades arriving live, and the completed blotter, and narrate
the WebSocket-push + chunked-pull design from `ARCHITECTURE.md`.
