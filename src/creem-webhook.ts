/**
 * Creem.io Merchant of Record Webhook Handler for lokha-mcp
 *
 * Route: POST /webhook/creem
 * - Verifies `creem-signature` header (HMAC-SHA256 lowercase hex of raw body using CREEM_WEBHOOK_SECRET)
 * - Fail-closed if CREEM_WEBHOOK_SECRET is missing
 * - Handles `checkout.completed`, `subscription.active`, `subscription.paid`, `subscription.canceled`, `subscription.expired`, and `refund.created`
 * - Automatically provisions/revokes `lokha_pro_...` API keys in Turso (`mcp_pro_keys`)
 * - Supports both recurring subscriptions and one-time prepaid Credit Packs (1,000 Credits top-up)
 * - Automatically emails the new/topped-up `lokha_pro_...` key via lokha.today Resend service binding
 * - Computes exact integer 97% creator / 2% platform / 1% Agent Council split
 * - Sends high-signal Telegram revenue alert via encrypted env.TELEGRAM_BOT_TOKEN
 */

import { Env } from "./types";
import { computeSplit97_2_1 } from "./security/pyresec";
import { provisionProKey, revokeProKey } from "./turso";
import { fetchLokha } from "./tools/http";

export interface CreemEnv extends Env {
  CREEM_WEBHOOK_SECRET?: string;
  CREEM_API_KEY?: string;
}

interface ProductTierConfig {
  plan: string;
  dailyLimit: number;
  hourlyLimit: number;
  creditsToAdd?: number;
}

const PRO_PRODUCT_TIERS: Record<string, ProductTierConfig> = {
  prod_3ol2ixkUOCktFiC9nQaH2O: {
    plan: "credits_1000",
    dailyLimit: 500,
    hourlyLimit: 120,
    creditsToAdd: 1000,
  },
  prod_3cuI8Y4zhT8i35HHwKtbgB: { plan: "pro", dailyLimit: 2000, hourlyLimit: 300 },
  prod_6lFhbF1pqIucD6qJCI45eJ: { plan: "team", dailyLimit: 10000, hourlyLimit: 1000 },
  prod_1zIxHl2CZ7Efx4ZE3lBCNP: { plan: "member", dailyLimit: 500, hourlyLimit: 100 },
  prod_1QoaqCLA6UqaNTBH76XzqZ: { plan: "member_yearly", dailyLimit: 500, hourlyLimit: 100 },
};

function resolveTier(productId: string, productName: string): ProductTierConfig | null {
  if (productId && PRO_PRODUCT_TIERS[productId]) {
    return PRO_PRODUCT_TIERS[productId];
  }
  const lower = productName.toLowerCase();
  if (lower.includes("credit")) {
    return { plan: "credits_1000", dailyLimit: 500, hourlyLimit: 120, creditsToAdd: 1000 };
  }
  if (lower.includes("team") || lower.includes("shield")) {
    return { plan: "team", dailyLimit: 10000, hourlyLimit: 1000 };
  }
  if (lower.includes("pro") || lower.includes("mcp")) {
    return { plan: "pro", dailyLimit: 2000, hourlyLimit: 300 };
  }
  if (lower.includes("monthly") || lower.includes("yearly") || lower.includes("member")) {
    return { plan: "member", dailyLimit: 500, hourlyLimit: 100 };
  }
  return null;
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
  const amountCents = Number(obj.order?.amount ?? obj.amount ?? 0);
  const amountMicros = Math.max(0, Math.round(amountCents) * 10000);
  const split = computeSplit97_2_1(amountMicros);
  const productId: string = String(obj.product?.id || obj.product_id || "");
  const productName: string = String(obj.product?.name || productId || "Lokha MCP Credits");
  const subscriptionId: string | undefined =
    obj.subscription?.id || (eventType.startsWith("subscription.") ? obj.id : undefined);
  const customerId: string | undefined = obj.customer?.id || obj.customer_id;
  const customerEmail: string = obj.customer?.email || "anonymous";
  const maskedEmail = customerEmail.includes("@")
    ? `${customerEmail.slice(0, 3)}***@${customerEmail.split("@")[1]}`
    : customerEmail;

  let provisioningStatus: {
    action: string;
    plan?: string;
    keyPrefix?: string;
    creditsRemaining?: number | null;
    emailQueued?: boolean;
    error?: string;
  } = { action: "none" };

  try {
    if (["checkout.completed", "subscription.active", "subscription.paid"].includes(eventType)) {
      const tier = resolveTier(productId, productName);
      if (tier && customerEmail !== "anonymous") {
        const prov = await provisionProKey(env, {
          email: customerEmail,
          plan: tier.plan,
          productId,
          subscriptionId,
          customerId,
          dailyLimit: tier.dailyLimit,
          hourlyLimit: tier.hourlyLimit,
          creditsToAdd: tier.creditsToAdd,
        });
        if (prov.ok && prov.apiKey) {
          const shouldEmail = Boolean(prov.created || eventType === "checkout.completed");
          if (shouldEmail) {
            ctx.waitUntil(
              sendProWelcomeEmail(env, {
                email: customerEmail,
                apiKey: prov.apiKey,
                plan: tier.plan,
                productName,
                dailyLimit: tier.dailyLimit,
                hourlyLimit: tier.hourlyLimit,
                creditsRemaining: prov.creditsRemaining ?? null,
              })
            );
          }
          provisioningStatus = {
            action: prov.created
              ? "provisioned"
              : tier.creditsToAdd
                ? "credited"
                : "reactivated",
            plan: tier.plan,
            keyPrefix: `${prov.apiKey.slice(0, 14)}...`,
            creditsRemaining: prov.creditsRemaining ?? null,
            emailQueued: shouldEmail,
          };
        } else {
          provisioningStatus = { action: "error", plan: tier.plan, error: prov.error };
        }
      }
    } else if (["subscription.canceled", "subscription.expired", "refund.created"].includes(eventType)) {
      const rev = await revokeProKey(env, {
        subscriptionId,
        email: customerEmail !== "anonymous" ? customerEmail : undefined,
      });
      provisioningStatus = rev.ok
        ? { action: "revoked" }
        : { action: "error", error: rev.error };
    }
  } catch (err: any) {
    console.error("[Creem Webhook Provisioning Error]:", err?.message || err);
    provisioningStatus = { action: "error", error: err?.message || "Provisioning failed" };
  }

  ctx.waitUntil(
    notifySale(env, {
      eventType,
      productName,
      amountUsd: (amountCents / 100).toFixed(2),
      maskedEmail,
      split,
      provisioningAction: provisioningStatus.action,
      plan: provisioningStatus.plan,
    })
  );

  return json({
    ok: true,
    eventType,
    creditedMicros: amountMicros,
    split,
    provisioning: provisioningStatus,
  });
}

async function sendProWelcomeEmail(
  env: CreemEnv,
  info: {
    email: string;
    apiKey: string;
    plan: string;
    productName: string;
    dailyLimit: number;
    hourlyLimit: number;
    creditsRemaining?: number | null;
  }
): Promise<void> {
  if (!env.LOKHA_API_KEY) {
    console.warn("[Creem Welcome Email] Missing LOKHA_API_KEY for internal dispatch");
    return;
  }
  const baseUrl = env.LOKHA_API_URL || "https://lokha.today";
  await fetchLokha(env, `${baseUrl}/api/internal/send-pro-welcome`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.LOKHA_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(info),
  })
    .then(async (res) => {
      if (!res.ok) {
        console.warn("[Creem Welcome Email Error]:", res.status, await res.text().catch(() => ""));
      }
    })
    .catch((err: any) => console.warn("[Creem Welcome Email Network Error]:", err?.message || err));
}

async function notifySale(
  env: CreemEnv,
  info: {
    eventType: string;
    productName: string;
    amountUsd: string;
    maskedEmail: string;
    split: ReturnType<typeof computeSplit97_2_1>;
    provisioningAction?: string;
    plan?: string;
  }
): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  if (
    ![
      "checkout.completed",
      "subscription.active",
      "subscription.paid",
      "subscription.canceled",
      "refund.created",
    ].includes(info.eventType)
  ) {
    return;
  }

  const text =
    `💰 <b>Creem.io Event: ${info.eventType}</b>\n\n` +
    `• <b>Product:</b> ${info.productName}\n` +
    `• <b>Amount:</b> $${info.amountUsd} USD\n` +
    `• <b>Customer:</b> <code>${info.maskedEmail}</code>\n` +
    `• <b>Provisioning:</b> ${info.provisioningAction || "none"}${info.plan ? ` (${info.plan})` : ""}\n` +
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
