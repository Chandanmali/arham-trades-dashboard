import express from "express";
import cors from "cors";
import http from "node:http";
import { WebSocketServer } from "ws";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const PORT = process.env.PORT || 5000;
const MOCK_API_URL = process.env.MOCK_API_URL || "http://localhost:4000";
const PULL_PAGE_LIMIT = Number(process.env.PULL_PAGE_LIMIT || 100);
const HEARTBEAT_INTERVAL_MS = 20000; // keep well under the 30s connection kill

// ---------------------------------------------------------------------------
// In-memory state (a real system would use a DB / cache; kept simple here)
// ---------------------------------------------------------------------------
const state = {
  trades: [],
  pull: {
    inProgress: false,
    pulledCount: 0,
    totalCount: null,
    startedAt: null,
    completedAt: null,
    error: null,
  },
};

// ---------------------------------------------------------------------------
// WebSocket push layer
// ---------------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

function send(ws, type, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify({ type, payload }));
  }
}

function broadcast(type, payload) {
  const message = JSON.stringify({ type, payload });
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(message);
  }
}

wss.on("connection", (ws) => {
  // Dashboard opens instantly: send whatever has been pulled so far,
  // even if a pull is still running.
  send(ws, "snapshot", { trades: state.trades, pull: state.pull });

  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });
});

// Ping every HEARTBEAT_INTERVAL_MS so the underlying connection never sits
// idle long enough for a network device to kill it, and to drop dead clients.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_INTERVAL_MS);

wss.on("close", () => clearInterval(heartbeat));

// ---------------------------------------------------------------------------
// Puller: fetches the mock API in short, bounded requests (never holding a
// connection open anywhere near 30s) and pushes each new batch immediately.
// ---------------------------------------------------------------------------
let pullInFlight = false;

async function runPull() {
  if (pullInFlight) return; // avoid overlapping pulls
  pullInFlight = true;

  state.pull = {
    inProgress: true,
    pulledCount: 0,
    totalCount: null,
    startedAt: new Date().toISOString(),
    completedAt: null,
    error: null,
  };
  broadcast("pull:started", state.pull);

  let cursor = 0;
  try {
    while (true) {
      const url = `${MOCK_API_URL}/getTrades?cursor=${cursor}&limit=${PULL_PAGE_LIMIT}`;
      const res = await fetch(url); // each call is short-lived (< couple seconds)
      if (!res.ok) throw new Error(`Mock API returned ${res.status}`);
      const page = await res.json();

      if (page.trades.length > 0) {
        state.trades.push(...page.trades);
        state.pull.pulledCount = state.trades.length;
        state.pull.totalCount = page.totalCount;

        // Push the new trades to every open dashboard connection right away.
        broadcast("trades:new", {
          trades: page.trades,
          pull: state.pull,
        });
      }

      if (!page.hasMore) break;
      cursor = page.nextCursor;
    }

    state.pull.inProgress = false;
    state.pull.completedAt = new Date().toISOString();
    broadcast("pull:complete", state.pull);
  } catch (err) {
    state.pull.inProgress = false;
    state.pull.error = String(err.message || err);
    broadcast("pull:error", state.pull);
    console.error("Pull failed:", err);
  } finally {
    pullInFlight = false;
  }
}

// ---------------------------------------------------------------------------
// REST endpoints
// ---------------------------------------------------------------------------
app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.get("/api/trades", (_req, res) => {
  res.json({ trades: state.trades, pull: state.pull });
});

app.post("/api/pull/start", (_req, res) => {
  if (pullInFlight) {
    return res.status(409).json({ message: "A pull is already in progress" });
  }
  // Reset the store for a fresh demo pull; comment this out to accumulate.
  state.trades = [];
  runPull();
  res.json({ message: "Pull started" });
});

server.listen(PORT, () => {
  console.log(`Backend (REST + WebSocket) listening on http://localhost:${PORT}`);
  console.log(`WebSocket endpoint: ws://localhost:${PORT}/ws`);
  // Kick off an initial pull automatically on boot.
  runPull();
});
