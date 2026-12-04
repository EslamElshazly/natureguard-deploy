// Generates demo traffic against the API: mostly normal requests, some client errors,
// a few server errors and a few slow requests. Needs Node.js 18+ (built-in fetch).
//   node scripts/traffic.mjs                 -> 200 requests to http://localhost:4000
//   node scripts/traffic.mjs 500 http://localhost:4000
const total = Number(process.argv[2] ?? 200);
const base = process.argv[3] ?? "http://localhost:4000";
const missingId = "00000000-0000-4000-8000-000000000000";

// [weight, method, path, label]
const scenarios = [
  [30, "GET", "/api/v1/events", "list events (200)"],
  [10, "GET", "/api/v1/events?type=hiking", "filter events (200)"],
  [10, "GET", "/health", "health (200)"],
  [8, "GET", `/api/v1/events/${missingId}`, "missing event (404)"],
  [8, "GET", "/api/v1/events/not-a-uuid", "invalid id (400)"],
  [8, "GET", "/api/v1/profiles/me", "no token (401)"],
  [6, "GET", "/api/v1/does-not-exist", "unknown route (404)"],
  [5, "GET", "/demo/error", "server error (500)"],
  [5, "GET", "/demo/slow?ms=1500", "slow request (1.5 s)"],
];
const weightSum = scenarios.reduce((sum, [w]) => sum + w, 0);

function pick() {
  let r = Math.random() * weightSum;
  for (const s of scenarios) {
    r -= s[0];
    if (r <= 0) return s;
  }
  return scenarios[0];
}

const counts = new Map();
let done = 0;

async function worker() {
  while (done < total) {
    done += 1;
    const [, method, path, label] = pick();
    let status = "network error";
    try {
      const res = await fetch(base + path, { method });
      status = res.status;
      await res.arrayBuffer();
    } catch {
      /* counted as network error */
    }
    const key = `${label} -> ${status}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
  }
}

console.log(`Sending ${total} requests to ${base} ...`);
await Promise.all(Array.from({ length: 5 }, worker));
console.log("\nResult:");
for (const [key, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${key}`);
