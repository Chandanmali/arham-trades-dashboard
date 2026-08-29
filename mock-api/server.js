import express from "express";
import cors from "cors";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
// TOTAL_TRADES / PAGE_SIZE control how many pages a full pull needs.
// FULL_PULL_DURATION_MS is the target wall-clock time for a *full* pull if a
// client pages through everything back-to-back (simulates "up to 15 minutes").
// The per-page delay is derived from these so no single request ever gets
// close to the 30s connection-kill limit.
const PORT = process.env.PORT || 4000;
const TOTAL_TRADES = Number(process.env.TOTAL_TRADES || 4000);
const PAGE_SIZE = Number(process.env.PAGE_SIZE || 100);
const FULL_PULL_DURATION_MS = Number(
  process.env.FULL_PULL_DURATION_MS || 15 * 60 * 1000 // 15 minutes
);
const MAX_SAFE_PAGE_DELAY_MS = 20000; // stay well clear of the 30s kill

const totalPages = Math.ceil(TOTAL_TRADES / PAGE_SIZE);
const computedPageDelay = Math.floor(FULL_PULL_DURATION_MS / totalPages);
// Explicit override wins (handy for fast local demos: PAGE_DELAY_MS=200)
const PAGE_DELAY_MS =
  process.env.PAGE_DELAY_MS !== undefined
    ? Number(process.env.PAGE_DELAY_MS)
    : Math.min(computedPageDelay, MAX_SAFE_PAGE_DELAY_MS);

// ---------------------------------------------------------------------------
// Deterministic seeded data so every run/demo looks the same
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(42);

const SYMBOLS = [
  "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "HINDUNILVR",
  "SBIN", "BHARTIARTL", "ITC", "KOTAKBANK", "LT", "AXISBANK",
  "ASIANPAINT", "MARUTI", "WIPRO", "ADANIENT", "TATASTEEL", "SUNPHARMA",
];
const CLIENTS = [
  "Alpha Capital", "Zenith Wealth", "Meridian Advisors", "Blue Anchor Fund",
  "Northgate Securities", "Vantage Partners", "Silverline Trust", "Oakfield AMC",
  "Crestview Investments", "Harbor Point Capital",
];

function generateTrades(count) {
  const trades = [];
  const startTime = Date.now() - count * 1500; // spread timestamps into the past
  for (let i = 0; i < count; i++) {
    const symbol = SYMBOLS[Math.floor(rand() * SYMBOLS.length)];
    const client = CLIENTS[Math.floor(rand() * CLIENTS.length)];
    const quantity = Math.floor(rand() * 5000) + 1;
    const price = Math.round((rand() * 4000 + 10) * 100) / 100;
    trades.push({
      tradeId: `T${String(i + 1).padStart(6, "0")}`,
      client,
      symbol,
      quantity,
      price,
      timestamp: new Date(startTime + i * 1500).toISOString(),
    });
  }
  return trades;
}

const ALL_TRADES = generateTrades(TOTAL_TRADES);

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", totalTrades: TOTAL_TRADES, pageSize: PAGE_SIZE, pageDelayMs: PAGE_DELAY_MS });
});

/**
 * GET /getTrades?cursor=0&limit=100
 *
 * Cursor-based pagination. Each call is deliberately delayed by
 * PAGE_DELAY_MS to simulate a slow exchange feed, but the delay is always
 * kept far under the 30s connection-kill threshold. A consumer that keeps
 * calling this endpoint with the returned nextCursor will, over many short
 * requests, reconstruct the full ~15 minute pull without ever holding a
 * single connection open for more than a couple of seconds.
 */
app.get("/getTrades", async (req, res) => {
  const cursor = Math.max(0, parseInt(req.query.cursor ?? "0", 10) || 0);
  const limit = Math.min(
    500,
    Math.max(1, parseInt(req.query.limit ?? String(PAGE_SIZE), 10) || PAGE_SIZE)
  );

  if (PAGE_DELAY_MS > 0) {
    await new Promise((resolve) => setTimeout(resolve, PAGE_DELAY_MS));
  }

  const page = ALL_TRADES.slice(cursor, cursor + limit);
  const nextCursor = cursor + page.length;
  const hasMore = nextCursor < ALL_TRADES.length;

  res.json({
    trades: page,
    cursor,
    nextCursor: hasMore ? nextCursor : null,
    hasMore,
    totalCount: ALL_TRADES.length,
    pageDelayMs: PAGE_DELAY_MS,
  });
});

app.listen(PORT, () => {
  console.log(`Mock BSE API listening on http://localhost:${PORT}`);
  console.log(
    `  ${ALL_TRADES.length} trades seeded, ${totalPages} pages of ${PAGE_SIZE}, ` +
      `~${PAGE_DELAY_MS}ms delay/page (=> full pull ≈ ${Math.round(
        (PAGE_DELAY_MS * totalPages) / 1000
      )}s)`
  );
});
