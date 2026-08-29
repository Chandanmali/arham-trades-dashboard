// Backend WebSocket URL. Override by opening the page as
// index.html?backend=ws://some-host:5000/ws
const params = new URLSearchParams(location.search);
const WS_URL =
  params.get("backend") ||
  `ws://${location.hostname || "localhost"}:5000/ws`;

const el = {
  connDot: document.getElementById("connDot"),
  connLabel: document.getElementById("connLabel"),
  pullStatus: document.getElementById("pullStatus"),
  pulledCount: document.getElementById("pulledCount"),
  totalCount: document.getElementById("totalCount"),
  tickerFill: document.getElementById("tickerFill"),
  pullTiming: document.getElementById("pullTiming"),
  pullNote: document.getElementById("pullNote"),
  blotterBody: document.getElementById("blotterBody"),
};

let reconnectDelay = 1000;
const MAX_RECONNECT_DELAY = 15000;

function setConnState(state) {
  el.connDot.classList.remove("live", "error");
  if (state === "live") {
    el.connDot.classList.add("live");
    el.connLabel.textContent = "live";
  } else if (state === "error") {
    el.connDot.classList.add("error");
    el.connLabel.textContent = "disconnected — retrying…";
  } else {
    el.connLabel.textContent = "connecting…";
  }
}

function formatMoney(n) {
  return Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString("en-IN", { hour12: false });
}

function renderPullState(pull) {
  if (!pull) return;
  el.pulledCount.textContent = pull.pulledCount ?? 0;
  el.totalCount.textContent = pull.totalCount ?? "—";

  const pct = pull.totalCount ? Math.min(100, (pull.pulledCount / pull.totalCount) * 100) : 0;
  el.tickerFill.style.width = `${pct}%`;

  el.pullStatus.classList.remove("done", "error");
  if (pull.error) {
    el.pullStatus.textContent = `Pull failed: ${pull.error}`;
    el.pullStatus.classList.add("error");
  } else if (pull.inProgress) {
    el.pullStatus.textContent = "Pull in progress — showing trades as they arrive";
  } else if (pull.completedAt) {
    el.pullStatus.textContent = "Pull complete";
    el.pullStatus.classList.add("done");
  } else {
    el.pullStatus.textContent = "Waiting for feed…";
  }

  if (pull.startedAt) {
    const start = new Date(pull.startedAt);
    const end = pull.completedAt ? new Date(pull.completedAt) : new Date();
    const secs = Math.round((end - start) / 1000);
    el.pullTiming.textContent = pull.completedAt
      ? `completed in ${secs}s`
      : `elapsed ${secs}s`;
  }
}

function tradeRowHtml(trade) {
  return `
    <td>${trade.tradeId}</td>
    <td class="client">${trade.client}</td>
    <td class="symbol">${trade.symbol}</td>
    <td class="num">${trade.quantity.toLocaleString("en-IN")}</td>
    <td class="num">₹${formatMoney(trade.price)}</td>
    <td>${formatTime(trade.timestamp)}</td>
  `;
}

function clearEmptyRow() {
  const emptyRow = el.blotterBody.querySelector(".empty-row");
  if (emptyRow) emptyRow.remove();
}

function renderSnapshot(trades) {
  clearEmptyRow();
  el.blotterBody.innerHTML = "";
  const fragment = document.createDocumentFragment();
  // newest first
  for (let i = trades.length - 1; i >= 0; i--) {
    const tr = document.createElement("tr");
    tr.innerHTML = tradeRowHtml(trades[i]);
    fragment.appendChild(tr);
  }
  el.blotterBody.appendChild(fragment);
}

function prependNewTrades(trades) {
  clearEmptyRow();
  // newest-arrived on top; within the batch, newest last -> reverse it
  for (let i = trades.length - 1; i >= 0; i--) {
    const tr = document.createElement("tr");
    tr.className = "row-new";
    tr.innerHTML = tradeRowHtml(trades[i]);
    el.blotterBody.insertBefore(tr, el.blotterBody.firstChild);
  }
}

function connect() {
  setConnState("connecting");
  const ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    setConnState("live");
    reconnectDelay = 1000;
  };

  ws.onmessage = (event) => {
    const { type, payload } = JSON.parse(event.data);
    switch (type) {
      case "snapshot":
        renderSnapshot(payload.trades);
        renderPullState(payload.pull);
        break;
      case "trades:new":
        prependNewTrades(payload.trades);
        renderPullState(payload.pull);
        break;
      case "pull:started":
        el.blotterBody.innerHTML = "";
        renderPullState(payload);
        el.pullNote.textContent = "";
        break;
      case "pull:complete":
        renderPullState(payload);
        el.pullNote.textContent = "All trades pulled — feed will push any new pulls automatically.";
        break;
      case "pull:error":
        renderPullState(payload);
        break;
    }
  };

  ws.onclose = () => {
    setConnState("error");
    // Reconnect the underlying connection (not a data poll) with backoff.
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.6, MAX_RECONNECT_DELAY);
  };

  ws.onerror = () => ws.close();
}

connect();
