// End-to-end smoke test of the signed-in frontend pages, using a seeded test user.
// Needs both servers running (web on :3000, api on :4000). Cleans up after itself.
import "dotenv/config";
import { closeDb } from "../src/db/client.js";
import { cleanTestData, completeProfile, participantEmail } from "../tests/integration/helpers.js";

const SUPABASE_URL = process.env.SUPABASE_URL!;
const KEY = process.env.SUPABASE_PUBLISHABLE_KEY!;
const WEB = "http://localhost:3000";
const API = "http://localhost:4000/api/v1";
const ref = new URL(SUPABASE_URL).hostname.split(".")[0];

function check(label: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) process.exitCode = 1;
}

async function signIn(email: string) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: process.env.TEST_USER_PASSWORD }),
  });
  if (!res.ok) throw new Error(`sign-in failed ${res.status}`);
  return (await res.json()) as { access_token: string };
}

/** Builds the cookie header @supabase/ssr reads, chunked the same way it writes it. */
function sessionCookie(session: object): string {
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  const name = `sb-${ref}-auth-token`;
  const size = 3180;
  if (value.length <= size) return `${name}=${value}`;
  const chunks: string[] = [];
  for (let i = 0; i * size < value.length; i++) chunks.push(`${name}.${i}=${value.slice(i * size, (i + 1) * size)}`);
  return chunks.join("; ");
}

async function api(path: string, token: string, method = "GET", body?: object) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await res.json()) as { data: any; error?: { code: string } };
}

async function page(path: string, cookie: string) {
  const res = await fetch(`${WEB}${path}`, { headers: { cookie }, redirect: "manual" });
  return { status: res.status, html: await res.text(), location: res.headers.get("location") };
}

await cleanTestData();
try {
  const email = participantEmail(1);
  await completeProfile(1);
  const session = await signIn(email);
  const token = session.access_token;
  const cookie = sessionCookie(session);

  const events = ((await (await fetch(`${API}/events?pageSize=50`)).json()) as { data: any[] }).data;
  const free = events.find((e) => e.feeKurus === 0)!;
  const paid = events.find((e) => e.feeKurus > 0 && e.type === "camping")!;

  // Signed-in navbar
  const home = await page("/events", cookie);
  check("navbar shows My bookings when signed in", home.html.includes("My bookings"));

  // Event page before booking: the dialog trigger, not the login prompt
  const before = await page(`/events/${free.id}`, cookie);
  check("event page offers booking to a signed-in user", before.html.includes("Book this event") && !before.html.includes("Log in to book"));

  // Book the free event (same calls the dialog makes)
  const joined = await api(`/events/${free.id}/join`, token, "POST", {});
  check("free booking confirmed", joined.data?.status === "confirmed");
  const after = await page(`/events/${free.id}`, cookie);
  check("event page shows the booked state", after.html.includes("You are booked"));
  check("WhatsApp link visible after booking", after.html.includes("chat.whatsapp.com"));

  // Paid camping event: hold, checkout page, mock success
  const held = await api(`/events/${paid.id}/join`, token, "POST", { needsSeat: true });
  check("paid booking waits for payment", held.data?.status === "pending_payment");
  const checkout = await api(`/participations/${held.data.id}/checkout`, token, "POST");
  const checkoutPath = new URL(checkout.data.payment.checkoutUrl).pathname;
  const checkoutPage = await page(checkoutPath, cookie);
  check("mock checkout page renders the amount", checkoutPage.status === 200 && checkoutPage.html.includes("450 TRY"));
  const paidResult = await api(`/payments/${checkout.data.payment.id}/mock-complete`, token, "POST", { outcome: "success" });
  check("mock payment confirms the seat", paidResult.data?.participationStatus === "confirmed");

  // Bookings page lists both
  const bookings = await page("/bookings", cookie);
  check("bookings page loads for a signed-in user", bookings.status === 200);
  check("bookings page lists both events", bookings.html.includes(free.title) && bookings.html.includes(paid.title.replace("&", "&amp;")));
  check("bookings page offers cancel", bookings.html.includes("Cancel booking"));

  // Someone else's payment is not visible
  const other = await signIn(participantEmail(2));
  const foreign = await page(checkoutPath, sessionCookie(other));
  check("another user's checkout page is 404", foreign.status === 404);
} finally {
  await cleanTestData();
  await closeDb();
}
