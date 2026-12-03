/**
 * Creem.io Merchant of Record Webhook Handler for lokha-mcp
 *
 * Route: POST /webhook/creem
 * - Verifies `creem-signature` header (HMAC-SHA256 lowercase hex of raw body using CREEM_WEBHOOK_SECRET)
 * - Fail-closed if CREEM_WEBHOOK_SECRET is missing
 * - Handles `checkout.completed`, `subscription.active`, `subscription.paid`, and `refund.created`
 * - Computes exact integer 97% creator / 2% platform / 1% Agent Council split
 * - Sends high-signal Telegram revenue alert via encrypted env.TELEGRAM_BOT_TOKEN
 */

import { Env } from "./types";
import { computeSplit97_2_1 } from "./security/pyresec";

export interface CreemEnv extends Env {
  CREEM_WEBHOOK_SECRET?: string;
  CREEM_API_KEY?: string;
}

export async function verifyCreemSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const cleanSig = signatureHeader.trim().toLowerCase();
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (expectedHex.length !== cleanSig.length) return false;
  let diff = 0;
  for (let i = 0; i < expectedHex.length; i++) {
    diff |= expectedHex.charCodeAt(i) ^ cleanSig.charCodeAt(i);
  }
  return diff === 0;
}

export async function handleCreemWebhook(
  request: Request,
  env: CreemEnv,
  ctx: ExecutionContext
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "Method Not Allowed" }, 405);
  }

  const secret = env.CREEM_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[Creem Webhook] Missing CREEM_WEBHOOK_SECRET env secret");
    return json({ error: "Webhook secret not configured" }, 500);
  }

  const rawBody = await request.text();
  const sigHeader =
    request.headers.get("creem-signature") ||
    request.headers.get("x-creem-signature");

  const valid = await verifyCreemSignature(rawBody, sigHeader, secret);
  if (!valid) {
    console.warn("[Creem Webhook] Invalid HMAC signature");
    return json({ error: "Invalid signature" }, 401);
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  const eventType: string = event.eventType || event.type || "unknown";
  const obj = event.object || event.data || {};
  // Creem amounts are in smallest currency unit (cents); convert to micro-cents (1 cent = 10,000 micros)
  const amountCents = Number(obj.order?.amount ?? obj.amount ?? 0);
  const amountMicros = Math.max(0, Math.round(amountCents) * 10000);
  const split = computeSplit97_2_1(amountMicros);
  const productName = obj.product?.name || obj.product_id || "Lokha MCP Credits";
  const customerEmail: string = obj.customer?.email || "anonymous";
  const maskedEmail = customerEmail.includes("@")
    ? `${customerEmail.slice(0, 3)}***@${customerEmail.split("@")[1]}`
    : customerEmail;

  ctx.waitUntil(
    notifySale(env, {
      eventType,
      productName,
      amountUsd: (amountCents / 100).toFixed(2),
      maskedEmail,
      split,
    })
  );

  return json({
    ok: true,
    eventType,
    creditedMicros: amountMicros,
    split,
  });
}

async function notifySale(
  env: CreemEnv,
  info: {
    eventType: string;
    productName: string;
    amountUsd: string;
    maskedEmail: string;
    split: ReturnType<typeof computeSplit97_2_1>;
  }
): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  if (!["checkout.completed", "subscription.active", "subscription.paid", "refund.created"].includes(info.eventType)) {
    return;
  }

  const text =
    `💰 <b>Creem.io Event: ${info.eventType}</b>\n\n` +
    `• <b>Product:</b> ${info.productName}\n` +
    `• <b>Amount:</b> $${info.amountUsd} USD\n` +
    `• <b>Customer:</b> <code>${info.maskedEmail}</code>\n` +
    `• <b>97/2/1 Split (USD):</b> Creator $${(info.split.creatorMicros / 1e6).toFixed(4)} | Platform $${(info.split.platformMicros / 1e6).toFixed(4)} | Council $${(info.split.councilMicros / 1e6).toFixed(4)}`;

  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID,
      text,
      parse_mode: "HTML",
    }),
  }).catch((err: any) => console.warn("[Creem Telegram Alert Error]:", err.message));
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
