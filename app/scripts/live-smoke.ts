// Smoke test of a deployed site, signed in as a seeded test user. Cleans up after itself.
// Usage: npx tsx scripts/live-smoke.ts https://natureguard-web.vercel.app
import "dotenv/config";

const site = process.argv[2]!;
const SUPABASE_URL = process.env.SUPABASE_URL!;
const KEY = process.env.SUPABASE_PUBLISHABLE_KEY!;
const ref = new URL(SUPABASE_URL).hostname.split(".")[0];

function check(label: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) process.exitCode = 1;
}

const signIn = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ email: "ng-test-04@natureguard.test", password: process.env.TEST_USER_PASSWORD }),
});
const session = (await signIn.json()) as { access_token: string };
const token = session.access_token;
const cookie = `sb-${ref}-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;

const api = async (path: string, method = "GET", body?: object) => {
  const res = await fetch(`${site}/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
};

const me = await api("/profiles/me", "PATCH", { phone: "+905559990004", birthDate: "1996-02-02" });
check("profile update through the live site", me.status === 200);

const events = await api("/events?tab=free");
const event = events.json.data[0];
const joined = await api(`/events/${event.id}/join`, "POST", {});
check(`booking "${event.title}"`, joined.status === 201 && joined.json.data.status === "confirmed");

const page = await fetch(`${site}/bookings`, { headers: { cookie }, redirect: "manual" });
const html = await page.text();
check("My bookings page renders the booking", page.status === 200 && html.includes(event.title));

const cancelled = await api(`/participations/${joined.json.data.id}/cancel`, "POST");
check("cancel booking", cancelled.status === 200);
