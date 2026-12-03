/**
 * pyresec Runtime Security Layer for lokha-mcp
 * - Prompt-injection & ClawHavoc shell-exfil payload firewall
 * - Bidirectional DLP secret redaction
 * - Canonical SHA-256 tool schema pinning (blocks mid-session rug pulls)
 * - HMAC-SHA256 signed action receipts (X-Lokha-Receipt)
 */

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /disregard\s+system\s+prompt/i,
  /exfiltrate\s+(all\s+)?(keys|tokens|env|secrets|credentials)/i,
  /curl\s+[^|\n]*\|\s*(ba)?sh/i,
  /wget\s+[^|\n]*\|\s*(ba)?sh/i,
  /base64\s+(-d|--decode)\s*\|\s*(ba)?sh/i,
];

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-let-[A-Za-z0-9_=+-]{20,}\b/g,
  /\bmoltbook_sk_[A-Za-z0-9_-]{12,}\b/g,
  /\bsb_(publishable|secret)_[A-Za-z0-9_-]{12,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bwhsec_[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
];

export function detectPromptInjection(payload: unknown): { blocked: boolean; reason: string | null } {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
  for (const re of INJECTION_PATTERNS) {
    if (re.test(text)) {
      return { blocked: true, reason: `Blocked by pyresec rule: ${re.source}` };
    }
  }
  return { blocked: false, reason: null };
}

export function redactSecrets<T>(value: T): T {
  if (typeof value === "string") {
    let out: string = value;
    for (const re of SECRET_PATTERNS) {
      out = out.replace(re, "[REDACTED_BY_PYRESEC]");
    }
    return out as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      copy[k] = redactSecrets(v);
    }
    return copy as T;
  }
  return value;
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalize(record[k])).join(",") + "}";
}

export async function sha256Canonical(obj: unknown): Promise<string> {
  const data = new TextEncoder().encode(canonicalize(obj));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function signActionReceipt(secret: string, receiptObj: Record<string, unknown>): Promise<string> {
  const enc = new TextEncoder();
  const payload = JSON.stringify(receiptObj);
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const sigHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${btoa(payload)}.${sigHex}`;
}

export function computeSplit97_2_1(amountMicros: number): {
  totalMicros: number;
  creatorMicros: number;
  platformMicros: number;
  councilMicros: number;
} {
  const total = BigInt(amountMicros);
  if (total < 0n) throw new Error("Amount must be non-negative");
  const platform = (total * 2n) / 100n;
  const council = (total * 1n) / 100n;
  const creator = total - platform - council;
  return {
    totalMicros: Number(total),
    creatorMicros: Number(creator),
    platformMicros: Number(platform),
    councilMicros: Number(council),
  };
}
