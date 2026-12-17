/**
 * Creem.io Merchant-of-Record MCP Tools (Owner-only)
 *
 * Uses env.CREEM_API_KEY (encrypted Cloudflare Worker Secret) with optional testMode
 * targeting https://test-api.creem.io/v1 vs https://api.creem.io/v1.
 */
import { z } from "zod";
import { CallerProfile, Env, ToolDefinition } from "../types";

type ToolCtx = {
  isPaid?: boolean;
  payer?: string;
  isAdmin?: boolean;
  memberKey?: string;
  caller?: CallerProfile;
};

function assertOwner(context?: ToolCtx): string | null {
  if (!context?.isAdmin && context?.caller?.role !== "owner") {
    return "Forbidden: Creem.io billing tools require owner authentication (OAuth 2.1 or master Bearer token).";
  }
  return null;
}

async function callCreem(
  endpoint: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: Record<string, unknown>;
    query?: Record<string, string | number | undefined>;
    testMode?: boolean;
  },
  env: Env
): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  const apiKey = (options.testMode ? env.CREEM_TEST_API_KEY : env.CREEM_API_KEY)?.trim();
  if (!apiKey) {
    const missingKey = options.testMode ? "CREEM_TEST_API_KEY" : "CREEM_API_KEY";
    return {
      ok: false,
      status: 401,
      error: `Missing ${missingKey} secret on Cloudflare Worker. Add it in Workers Settings -> Variables and Secrets.`,
    };
  }

  const base = options.testMode ? "https://test-api.creem.io/v1" : "https://api.creem.io/v1";
  const cleanPath = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  const url = new URL(`${base}${cleanPath}`);
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }

  const headers: Record<string, string> = {
    "x-api-key": apiKey,
    Accept: "application/json",
    "User-Agent": "Lokha-MCP-Gateway/1.0",
  };

  const init: RequestInit = { method: options.method || "GET", headers };
  if (options.body && ["POST", "PATCH"].includes(init.method || "")) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  try {
    const res = await fetch(url.toString(), init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: (data as any)?.message || (data as any)?.error || `Creem API HTTP ${res.status}`,
        data,
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err: any) {
    return { ok: false, status: 500, error: err?.message || "Creem API request failed" };
  }
}

export const creemTools: ToolDefinition[] = [
  {
    name: "creem_list_products",
    description: "List/search all products configured in Creem.io (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      pageNumber: z.number().int().min(1).optional().default(1).describe("Page number (default 1)"),
      pageSize: z.number().int().min(1).max(100).optional().default(20).describe("Items per page (default 20)"),
      testMode: z.boolean().optional().default(false).describe("Use Creem test-api.creem.io if true"),
    },
    handler: async (args: { pageNumber?: number; pageSize?: number; testMode?: boolean }, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      return callCreem("/products/search", { query: { page_number: args.pageNumber || 1, page_size: args.pageSize || 20 }, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_get_product",
    description: "Retrieve a single Creem.io product by product_id (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      productId: z.string().describe("Creem product ID (e.g. prod_...)"),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: { productId: string; testMode?: boolean }, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      return callCreem("/products", { query: { product_id: args.productId }, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_create_product",
    description: "Create a new one-time or recurring product in Creem.io (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      name: z.string().describe("Product name"),
      description: z.string().describe("Product description"),
      price: z.number().int().min(100).describe("Price in cents (e.g. 2900 = $29.00)"),
      currency: z.string().optional().default("USD").describe("3-letter ISO currency code (e.g. USD)"),
      billingType: z.enum(["onetime", "recurring"]).optional().default("recurring"),
      billingPeriod: z.enum(["every-month", "every-three-months", "every-six-months", "every-year", "once"]).optional().default("every-month"),
      taxMode: z.enum(["inclusive", "exclusive"]).optional().default("exclusive"),
      taxCategory: z.enum(["saas", "digital-goods-service", "ebooks"]).optional().default("saas"),
      defaultSuccessUrl: z.string().url().optional(),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      const billingType = args.billingType || "recurring";
      const body: Record<string, unknown> = {
        name: args.name,
        description: args.description,
        price: args.price,
        currency: args.currency || "USD",
        billing_type: billingType,
        tax_mode: args.taxMode || "exclusive",
        tax_category: args.taxCategory || "saas",
      };
      if (billingType === "recurring") {
        body.billing_period = args.billingPeriod && args.billingPeriod !== "once" ? args.billingPeriod : "every-month";
      }
      if (args.defaultSuccessUrl) body.default_success_url = args.defaultSuccessUrl;
      return callCreem("/products", { method: "POST", body, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_update_product",
    description: "Update an existing Creem.io product via PATCH /v1/products/{id} (e.g. default_success_url, name, description, price) (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      productId: z.string().describe("Creem product ID (e.g. prod_...)"),
      name: z.string().optional().describe("Updated product name"),
      description: z.string().optional().describe("Updated product description"),
      defaultSuccessUrl: z.string().url().optional().describe("Updated default_success_url after checkout"),
      taxMode: z.enum(["inclusive", "exclusive"]).optional(),
      taxCategory: z.enum(["saas", "digital-goods-service", "ebooks"]).optional(),
      imageUrl: z.string().url().optional(),
      testMode: z.boolean().optional().default(false).describe("Use Creem test-api.creem.io if true"),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      const body: Record<string, unknown> = {};
      if (args.name !== undefined) body.name = args.name;
      if (args.description !== undefined) body.description = args.description;
      if (args.defaultSuccessUrl !== undefined) body.default_success_url = args.defaultSuccessUrl;
      if (args.taxMode !== undefined) body.tax_mode = args.taxMode;
      if (args.taxCategory !== undefined) body.tax_category = args.taxCategory;
      if (args.imageUrl !== undefined) body.image_url = args.imageUrl;
      if (Object.keys(body).length === 0) {
        return { ok: false, error: "Provide at least one field to update (name, description, defaultSuccessUrl, taxMode, taxCategory, imageUrl)." };
      }
      return callCreem(`/products/${encodeURIComponent(args.productId)}`, { method: "PATCH", body, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_create_checkout",
    description: "Create a Creem.io checkout session and return a hosted payment URL (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      productId: z.string().describe("Creem product ID (e.g. prod_...)"),
      units: z.number().int().min(1).optional().default(1),
      discountCode: z.string().optional(),
      customerEmail: z.string().email().optional(),
      successUrl: z.string().url().optional(),
      requestId: z.string().optional(),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      const body: Record<string, unknown> = {
        product_id: args.productId,
        units: args.units || 1,
      };
      if (args.discountCode) body.discount_code = args.discountCode;
      if (args.customerEmail) body.customer = { email: args.customerEmail };
      if (args.successUrl) body.success_url = args.successUrl;
      if (args.requestId) body.request_id = args.requestId;
      return callCreem("/checkouts", { method: "POST", body, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_get_customer",
    description: "Retrieve a Creem.io customer by customer_id or email, or generate a billing portal link (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      action: z.enum(["get", "billing_portal"]).optional().default("get"),
      customerId: z.string().optional(),
      email: z.string().email().optional(),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      if (args.action === "billing_portal") {
        if (!args.customerId) return { ok: false, error: "customerId is required for billing_portal" };
        return callCreem("/customers/billing", { method: "POST", body: { customer_id: args.customerId }, testMode: args.testMode }, env);
      }
      return callCreem("/customers", { query: { customer_id: args.customerId, email: args.email }, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_manage_subscription",
    description: "Retrieve or cancel a Creem.io subscription (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      action: z.enum(["get", "cancel"]).default("get"),
      subscriptionId: z.string().describe("Creem subscription ID (e.g. sub_...)"),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: { action: "get" | "cancel"; subscriptionId: string; testMode?: boolean }, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      if (args.action === "cancel") {
        return callCreem(`/subscriptions/${encodeURIComponent(args.subscriptionId)}/cancel`, { method: "POST", testMode: args.testMode }, env);
      }
      return callCreem("/subscriptions", { query: { subscription_id: args.subscriptionId }, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_list_transactions",
    description: "List/search recent Creem.io payment transactions (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      pageNumber: z.number().int().min(1).optional().default(1),
      pageSize: z.number().int().min(1).max(100).optional().default(20),
      customerId: z.string().optional(),
      productId: z.string().optional(),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      return callCreem("/transactions/search", {
        query: {
          page_number: args.pageNumber || 1,
          page_size: args.pageSize || 20,
          customer_id: args.customerId,
          product_id: args.productId,
        },
        testMode: args.testMode,
      }, env);
    },
  },
  {
    name: "creem_create_discount",
    description: "Create a Creem.io discount/coupon code (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      name: z.string().describe("Internal discount name"),
      code: z.string().describe("Coupon code customers enter (e.g. LAUNCH20)"),
      type: z.enum(["percentage", "fixed"]).default("percentage"),
      percentage: z.number().min(1).max(100).optional().describe("Percentage off (1-100) if type=percentage"),
      amount: z.number().int().min(100).optional().describe("Fixed amount off in cents if type=fixed"),
      currency: z.string().optional().default("USD"),
      duration: z.enum(["forever", "once", "repeating"]).default("once"),
      appliesToProducts: z.array(z.string()).optional().describe("List of Creem product IDs"),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      const body: Record<string, unknown> = {
        name: args.name,
        code: args.code,
        type: args.type,
        duration: args.duration,
      };
      if (args.type === "percentage" && args.percentage) body.percentage = args.percentage;
      if (args.type === "fixed" && args.amount) {
        body.amount = args.amount;
        body.currency = args.currency || "USD";
      }
      if (args.appliesToProducts?.length) body.applies_to_products = args.appliesToProducts;
      return callCreem("/discounts", { method: "POST", body, testMode: args.testMode }, env);
    },
  },
  {
    name: "creem_manage_webhooks",
    description: "List, create, or delete Creem.io webhook endpoints via /v1/webhooks (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      action: z.enum(["list", "create", "delete"]).default("list"),
      webhookId: z.string().optional().describe("Required for delete"),
      url: z.string().url().optional().describe("Webhook URL (required for create)"),
      name: z.string().optional().describe("Webhook display name (for create)"),
      events: z.array(z.string()).optional().describe("Event list e.g. ['checkout.completed','subscription.paid']"),
      testMode: z.boolean().optional().default(false),
    },
    handler: async (args: any, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      if (args.action === "list") {
        return callCreem("/webhooks", { method: "GET", testMode: args.testMode }, env);
      }
      if (args.action === "create") {
        if (!args.url) return { ok: false, error: "url is required to create a webhook" };
        return callCreem("/webhooks", {
          method: "POST",
          body: {
            url: args.url,
            name: args.name || "Lokha MCP Webhook",
            events: args.events || ["checkout.completed", "subscription.paid", "subscription.canceled"],
          },
          testMode: args.testMode,
        }, env);
      }
      if (!args.webhookId) return { ok: false, error: "webhookId is required to delete a webhook" };
      return callCreem(`/webhooks/${encodeURIComponent(args.webhookId)}`, { method: "DELETE", testMode: args.testMode }, env);
    },
  },
];
