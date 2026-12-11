/**
 * Lightweight Turso Hrana HTTP v2 client for Cloudflare Workers (zero dependencies)
 * Also manages automated `mcp_pro_keys` provisioning for Creem.io subscriptions & credit packs.
 */
import { Env } from "./types";

export type SqlArg = string | number | boolean | null;

export interface TursoQueryResult {
  ok: boolean;
  rows?: Record<string, any>[];
  columns?: string[];
  rowsAffected?: number;
  lastInsertRowid?: string | null;
  error?: string;
}

function toHranaArg(val: SqlArg): Record<string, unknown> {
  if (val === null || val === undefined) return { type: "null" };
  if (typeof val === "boolean") return { type: "integer", value: val ? "1" : "0" };
  if (typeof val === "number") {
    return Number.isInteger(val)
      ? { type: "integer", value: String(val) }
      : { type: "float", value: val };
  }
  return { type: "text", value: String(val) };
}

function fromHranaValue(cell: any): any {
  if (!cell || cell.type === "null") return null;
  if (cell.type === "integer") return Number(cell.value);
  if (cell.type === "float") return Number(cell.value);
  return cell.value;
}

function normalizeTursoHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (trimmed.startsWith("libsql://")) {
    return `https://${trimmed.slice("libsql://".length)}`;
  }
  return trimmed;
}

export async function executeTursoSql(
  env: Env,
  sql: string,
  args: SqlArg[] = []
): Promise<TursoQueryResult> {
  const rawUrl = env.TURSO_DATABASE_URL?.trim();
  const authToken = env.TURSO_AUTH_TOKEN?.trim();
  if (!rawUrl || !authToken) {
    return {
      ok: false,
      error: "Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN on Cloudflare Worker.",
    };
  }

  const endpoint = `${normalizeTursoHttpUrl(rawUrl)}/v2/pipeline`;
  const payload = {
    requests: [
      {
        type: "execute",
        stmt: {
          sql,
          args: args.map(toHranaArg),
        },
      },
      { type: "close" },
    ],
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const text = await res.text();
    let json: any = {};
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, error: `Turso HTTP ${res.status}: ${text.slice(0, 300)}` };
    }

    if (!res.ok) {
      return {
        ok: false,
        error: json?.error || json?.message || `Turso HTTP ${res.status}`,
      };
    }

    const first = json?.results?.[0];
    if (!first) {
      return { ok: false, error: "Empty Turso pipeline response" };
    }
    if (first.type === "error") {
      return { ok: false, error: first.error?.message || "Turso SQL error" };
    }

    const result = first.response?.result || {};
    const columns: string[] = (result.cols || []).map((c: any) => c.name);
    const rows: Record<string, any>[] = (result.rows || []).map((r: any[]) => {
      const obj: Record<string, any> = {};
      for (let i = 0; i < columns.length; i++) {
        obj[columns[i]] = fromHranaValue(r[i]);
      }
      return obj;
    });

    return {
      ok: true,
      columns,
      rows,
      rowsAffected: Number(result.affected_row_count ?? 0),
      lastInsertRowid: result.last_insert_rowid ?? null,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Turso network error" };
  }
}

let proKeysTableReady = false;

export async function ensureProKeysTable(env: Env): Promise<void> {
  if (proKeysTableReady) return;
  const res = await executeTursoSql(
    env,
    `CREATE TABLE IF NOT EXISTS mcp_pro_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      api_key TEXT UNIQUE NOT NULL,
      email TEXT NOT NULL,
      plan TEXT NOT NULL,
      product_id TEXT,
      subscription_id TEXT,
      customer_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      daily_limit INTEGER NOT NULL DEFAULT 2000,
      hourly_limit INTEGER NOT NULL DEFAULT 300,
      credits_remaining INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
  );
  if (res.ok) {
    proKeysTableReady = true;
  }
}

export function generateProApiKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `lokha_pro_${hex}`;
}

export async function provisionProKey(
  env: Env,
  params: {
    email: string;
    plan: string;
    productId?: string;
    subscriptionId?: string;
    customerId?: string;
    dailyLimit: number;
    hourlyLimit: number;
    creditsToAdd?: number;
  }
): Promise<{
  ok: boolean;
  apiKey?: string;
  created?: boolean;
  creditsRemaining?: number | null;
  error?: string;
}> {
  await ensureProKeysTable(env);
  const now = new Date().toISOString();
  const normalizedEmail = params.email.trim().toLowerCase();
  const isCreditPack = typeof params.creditsToAdd === "number" && params.creditsToAdd > 0;

  // Check for existing key by subscription_id or (email + plan)
  const existing = params.subscriptionId
    ? await executeTursoSql(
        env,
        `SELECT api_key, credits_remaining FROM mcp_pro_keys WHERE subscription_id = ? LIMIT 1`,
        [params.subscriptionId]
      )
    : await executeTursoSql(
        env,
        `SELECT api_key, credits_remaining FROM mcp_pro_keys WHERE email = ? AND plan = ? LIMIT 1`,
        [normalizedEmail, params.plan]
      );

  if (existing.ok && existing.rows && existing.rows.length > 0) {
    const existingKey = String(existing.rows[0].api_key);
    if (isCreditPack) {
      const currentCredits = Number(existing.rows[0].credits_remaining ?? 0);
      const newBalance = Math.max(0, currentCredits) + params.creditsToAdd!;
      await executeTursoSql(
        env,
        `UPDATE mcp_pro_keys
         SET status = 'active', daily_limit = ?, hourly_limit = ?, credits_remaining = COALESCE(credits_remaining, 0) + ?, updated_at = ?
         WHERE api_key = ?`,
        [params.dailyLimit, params.hourlyLimit, params.creditsToAdd!, now, existingKey]
      );
      return { ok: true, apiKey: existingKey, created: false, creditsRemaining: newBalance };
    }

    await executeTursoSql(
      env,
      `UPDATE mcp_pro_keys
       SET status = 'active', daily_limit = ?, hourly_limit = ?, updated_at = ?
       WHERE api_key = ?`,
      [params.dailyLimit, params.hourlyLimit, now, existingKey]
    );
    return { ok: true, apiKey: existingKey, created: false, creditsRemaining: null };
  }

  const newKey = generateProApiKey();
  const initialCredits = isCreditPack ? params.creditsToAdd! : null;
  const insert = await executeTursoSql(
    env,
    `INSERT INTO mcp_pro_keys
      (api_key, email, plan, product_id, subscription_id, customer_id, status, daily_limit, hourly_limit, credits_remaining, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
    [
      newKey,
      normalizedEmail,
      params.plan,
      params.productId || null,
      params.subscriptionId || null,
      params.customerId || null,
      params.dailyLimit,
      params.hourlyLimit,
      initialCredits,
      now,
      now,
    ]
  );

  if (!insert.ok) {
    return { ok: false, error: insert.error || "Failed to insert Pro key" };
  }
  return { ok: true, apiKey: newKey, created: true, creditsRemaining: initialCredits };
}

export async function revokeProKey(
  env: Env,
  params: { subscriptionId?: string; email?: string }
): Promise<{ ok: boolean; rowsAffected?: number; error?: string }> {
  await ensureProKeysTable(env);
  const now = new Date().toISOString();
  if (params.subscriptionId) {
    const res = await executeTursoSql(
      env,
      `UPDATE mcp_pro_keys SET status = 'revoked', updated_at = ? WHERE subscription_id = ?`,
      [now, params.subscriptionId]
    );
    return { ok: res.ok, rowsAffected: res.rowsAffected, error: res.error };
  }
  if (params.email) {
    const res = await executeTursoSql(
      env,
      `UPDATE mcp_pro_keys SET status = 'revoked', updated_at = ? WHERE email = ?`,
      [now, params.email.trim().toLowerCase()]
    );
    return { ok: res.ok, rowsAffected: res.rowsAffected, error: res.error };
  }
  return { ok: false, error: "subscriptionId or email required to revoke Pro key" };
}

export async function lookupProKey(
  env: Env,
  apiKey: string
): Promise<{
  email: string;
  plan: string;
  dailyLimit: number;
  hourlyLimit: number;
  creditsRemaining: number | null;
} | null> {
  if (!apiKey || !apiKey.startsWith("lokha_pro_")) return null;
  const res = await executeTursoSql(
    env,
    `SELECT email, plan, daily_limit, hourly_limit, credits_remaining
     FROM mcp_pro_keys
     WHERE api_key = ? AND status = 'active'
     LIMIT 1`,
    [apiKey]
  );
  if (!res.ok || !res.rows || res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    email: String(row.email || "pro@lokha.today"),
    plan: String(row.plan || "pro"),
    dailyLimit: Number(row.daily_limit || 2000),
    hourlyLimit: Number(row.hourly_limit || 300),
    creditsRemaining:
      row.credits_remaining === null || row.credits_remaining === undefined
        ? null
        : Number(row.credits_remaining),
  };
}

export async function consumeProKeyCredit(
  env: Env,
  apiKey: string
): Promise<{ ok: boolean; consumed: boolean }> {
  if (!apiKey || !apiKey.startsWith("lokha_pro_")) return { ok: false, consumed: false };
  const now = new Date().toISOString();
  const res = await executeTursoSql(
    env,
    `UPDATE mcp_pro_keys
     SET credits_remaining = credits_remaining - 1, updated_at = ?
     WHERE api_key = ? AND status = 'active' AND credits_remaining > 0`,
    [now, apiKey]
  );
  return { ok: res.ok, consumed: Boolean(res.ok && (res.rowsAffected || 0) > 0) };
}
