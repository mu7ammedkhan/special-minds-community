/**
 * Hub Pass receiver: copy this file into an app as lib/hub-pass.ts.
 * No dependencies (Node's own crypto). It never creates tickets; it can only check them.
 *
 * A ticket is accepted only when:
 *   1. its Ed25519 signature matches the Hub's public key (HUB_SSO_PUBLIC_KEY);
 *   2. it was made for this app (aud === HUB_SSO_APP_ID), by the Hub, and is not expired (60 s);
 *   3. the Hub confirms, server to server, that this is its first and only use.
 */
import { createPublicKey, verify } from "node:crypto";

export type HubPassClaims = { iss: string; aud: string; sub: string; name: string; jti: string; iat: number; exp: number; amr: string[]; next: string };

export class HubPassError extends Error {}

export function hubPassReady(): boolean {
  return Boolean(process.env.HUB_SSO_PUBLIC_KEY && process.env.HUB_SSO_APP_ID && process.env.HUB_URL);
}

export async function acceptHubPass(ticket: string): Promise<HubPassClaims> {
  const publicKey = process.env.HUB_SSO_PUBLIC_KEY, appId = process.env.HUB_SSO_APP_ID, hubUrl = process.env.HUB_URL;
  if (!publicKey || !appId || !hubUrl) throw new HubPassError("Hub Pass is not configured in this app.");
  const parts = String(ticket ?? "").split(".");
  if (parts.length !== 3 || ticket.length > 4000) throw new HubPassError("Malformed ticket.");
  const [head, body, sig] = parts;

  const header = JSON.parse(Buffer.from(head, "base64url").toString()) as { alg?: string };
  if (header.alg !== "EdDSA") throw new HubPassError("Unexpected algorithm.");
  const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  if (!verify(null, Buffer.from(`${head}.${body}`), key, Buffer.from(sig, "base64url"))) throw new HubPassError("Bad signature.");

  const c = JSON.parse(Buffer.from(body, "base64url").toString()) as HubPassClaims;
  const now = Math.floor(Date.now() / 1000);
  if (c.iss !== "hamd-hub" || c.aud !== appId) throw new HubPassError("Ticket is for another app.");
  if (c.exp < now || c.iat > now + 30) throw new HubPassError("Ticket expired.");

  // Works once: the Hub marks it used. A copied or replayed ticket fails here.
  const res = await fetch(`${hubUrl.replace(/\/$/, "")}/api/pass/redeem`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticket }),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const r = (await res.json().catch(() => ({}))) as { ok?: boolean; email?: string; app?: string; reason?: string };
  if (!res.ok || !r.ok || r.email !== c.sub || r.app !== appId) throw new HubPassError(r.reason ?? "The Hub did not confirm the ticket.");
  return c;
}

/**
 * A path inside this app, never another site. Use it on claims.next (the signed
 * value), never on a form field. Browsers drop tabs and newlines from URLs, so
 * any control character or space is refused, and the result must stay on this origin.
 */
export function safeNext(next: unknown, fallback = "/"): string {
  const n = typeof next === "string" ? next : "";
  if (!n || n.length > 500 || !n.startsWith("/") || n.startsWith("//") || /[\u0000-\u0020\u007f\\]/.test(n)) return fallback;
  try {
    return new URL(n, "https://app.invalid").origin === "https://app.invalid" ? n : fallback;
  } catch {
    return fallback;
  }
}
