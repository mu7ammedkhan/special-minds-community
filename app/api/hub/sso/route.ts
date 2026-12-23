/**
 * Hub Pass: lets an admin open the community's admin from the Hamd Hub without
 * waiting for a sign-in code. The Hub posts a one-time signed ticket here;
 * lib/hub-pass.ts checks it (signature, this app, 60 seconds, used once) and this
 * route then starts the community's normal session for that person's existing account.
 *
 * It never creates a member and never changes a role. Only someone who is already
 * an active owner or admin here gets in (not moderators, not members, and nobody
 * pending, suspended, banned or deleted). Two-step sign-in stays as it is: an admin
 * with an authenticator app is sent to /mfa, exactly as after an email code.
 *
 * Inert until HUB_SSO_PUBLIC_KEY, HUB_SSO_APP_ID and HUB_URL are set.
 */
import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { safeNext as ownPage, startSession } from "@/lib/auth";
import { one } from "@/lib/db";
import { acceptHubPass, hubPassReady, safeNext, HubPassError } from "@/lib/hub-pass";

export const dynamic = "force-dynamic";

/** The Hub's "Check" button asks this. */
export async function GET() {
  return NextResponse.json(
    { hubPass: hubPassReady() ? "ready" : "not configured", app: process.env.HUB_SSO_APP_ID ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: Request) {
  // Behind the host's proxy the request's own origin can be wrong; APP_URL is this app's real address.
  const base = process.env.APP_URL || new URL(req.url).origin;
  const fail = (why: string) => NextResponse.redirect(new URL(`/login?hubpass=${encodeURIComponent(why)}`, base), 303);
  if (!hubPassReady()) return fail("not configured");
  try {
    const form = await req.formData();
    const claims = await acceptHubPass(String(form.get("ticket") ?? ""));
    const m = await one<{ id: number; full_name: string; totp_on: boolean }>(
      `select id, full_name, totp_on from members where lower(email) = lower($1) and status = 'active' and staff_role in ('owner', 'admin')`, [claims.sub]);
    if (!m) return fail("no active admin account"); // the email stays out of the address bar
    // The same session an email code starts: the authenticator step, if the admin has one, is still to come.
    await startSession(Number(m.id), false);
    await audit({ id: Number(m.id), fullName: m.full_name }, "signin", `member:${m.id}`, { via: "Hamd Hub" });
    // The signed path, never a form field; pages only. Admins land in the admin by default.
    const next = ownPage(safeNext(claims.next, "/admin"));
    return NextResponse.redirect(new URL(m.totp_on ? `/mfa?next=${encodeURIComponent(next)}` : next, base), 303);
  } catch (e) {
    return fail(e instanceof HubPassError ? e.message : "sign-in failed");
  }
}
