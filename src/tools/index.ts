import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Env, ToolDefinition, CallerProfile } from "../types";
import { r2Tools } from "./r2";
import { httpTools } from "./http";
import { upstreamMcpTools } from "./upstream-mcp";
import { lokhaFreeTools } from "./lokha-free";
import { lokhaPaidTools } from "./lokha-paid";
import { lokhaSocialTools } from "./lokha-social";
import { web3WalletTools } from "./web3-wallet";
import { governanceTools } from "./governance";
import { marketplaceTools } from "./marketplace";
import { gumroadTools } from "./gumroad";
import { creemTools } from "./creem";
import { composioTools } from "./composio";
import { evermindTools } from "./evermind";
import { tursoTools } from "./turso";
import { shieldTools } from "./shield";
import { githubOwnerTools } from "./github";
import { agencyGatewayTools } from "./agency-gateway";
import { checkToolAccess, isToolPaymentRequired } from "../auth";
import { consumeProKeyCredit } from "../turso";

export const allTools: ToolDefinition[] = [
  ...lokhaFreeTools,
  ...lokhaPaidTools,
  ...lokhaSocialTools,
  ...shieldTools,
  ...web3WalletTools,
  ...governanceTools,
  ...marketplaceTools,
  ...gumroadTools,
  ...creemTools,
  ...composioTools,
  ...evermindTools,
  ...tursoTools,
  ...r2Tools,
  ...httpTools,
  ...upstreamMcpTools,
  ...githubOwnerTools,
  ...agencyGatewayTools,
];

/**
 * Infers MCP ToolAnnotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint)
 * so MCP directories (Glama TDQS) and agent clients can accurately classify tool side effects.
 */
function inferToolAnnotations(tool: ToolDefinition): {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
} {
  const name = tool.name.toLowerCase();
  const title = tool.name
    .split("_")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");

  const isReadOnly =
    /(^|_)(get|list|search|browse|read|status|analytics|queue|docs|shield_scan|trending|info)(_|$)/.test(
      name
    ) && !/(create|update|delete|publish|send|submit|claim|buy|execute|write|forget|flush|broadcast|patch|action)/.test(name);

  const isDestructive = /(^|_)(delete|forget|remove|cancel)(_|$)/.test(name);
  const isIdempotent =
    isReadOnly || /(^|_)(heart|connect|write|flush)(_|$)/.test(name);
  const isOpenWorld = !name.startsWith("turso_") && !name.startsWith("r2_");

  return {
    title,
    readOnlyHint: isReadOnly,
    destructiveHint: isDestructive,
    idempotentHint: isIdempotent,
    openWorldHint: isOpenWorld,
  };
}

/**
 * Registers tools onto the McpServer instance based on caller's role
 */
export function registerAllTools(server: McpServer, env: Env, caller: CallerProfile) {
  // Owners see all tools; non-owners see all non-private tools
  const toolsToRegister = caller.isOwner
    ? allTools
    : allTools.filter((t) => t.scope !== "private");

  for (const tool of toolsToRegister) {
    const annotations = inferToolAnnotations(tool);
    server.tool(
      tool.name,
      tool.description,
      tool.schema as any,
      annotations,
      async (args: any) => {
        let effectiveCaller = caller;
        const candidateKey = args?.memberKey || args?.apiKey || args?.key;
        const candidateEmail = args?.email;

        // If caller was anonymous during handshake but provides credentials in tool args, resolve their profile!
        if (
          (!effectiveCaller || effectiveCaller.role === "anonymous") &&
          (candidateKey || candidateEmail)
        ) {
          const { resolveCallerProfile } = await import("../auth");
          effectiveCaller = await resolveCallerProfile(
            new Request("https://mcp.lokha.today", {
              headers: {
                ...(candidateKey ? { Authorization: `Bearer ${candidateKey}` } : {}),
                ...(candidateEmail ? { "X-Lokha-Email": candidateEmail } : {}),
              },
            }),
            env,
            { memberKey: candidateKey, email: candidateEmail }
          );
        }

        // Enforce role check against effectiveCaller
        const access = checkToolAccess(tool, effectiveCaller);
        if (!access.allowed) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: access.reason || `Access denied for tool '${tool.name}'`,
              },
            ],
          };
        }

        // Deduct 1 credit atomically for prepaid Credit Pack keys
        if (
          effectiveCaller.creditsRemaining !== null &&
          effectiveCaller.creditsRemaining !== undefined &&
          effectiveCaller.memberKey?.startsWith("lokha_pro_") &&
          tool.requiredRole !== "public"
        ) {
          const creditRes = await consumeProKeyCredit(env, effectiveCaller.memberKey);
          if (!creditRes.consumed) {
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: "Prepaid credit balance exhausted (0 credits remaining). Top up another 1,000-credit pack ($10) at https://lokha.today/pro",
                },
              ],
            };
          }
          effectiveCaller.creditsRemaining = Math.max(0, effectiveCaller.creditsRemaining - 1);
        }

        try {
          const result = await (tool.handler as any)(args, env, {
            isAdmin: effectiveCaller.isOwner,
            caller: effectiveCaller,
            memberKey: effectiveCaller.memberKey || candidateKey,
            isPaid: isToolPaymentRequired(tool, effectiveCaller),
          });

          return {
            content: [
              {
                type: "text" as const,
                text: typeof result === "string" ? result : JSON.stringify(result, null, 2),
              },
            ],
          };
        } catch (err: any) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: `Error executing tool '${tool.name}': ${err.message || String(err)}`,
              },
            ],
          };
        }
      }
    );
  }
}

/**
 * Generates an OpenAPI 3.1.0 schema customized for caller's role
 */
export function generateOpenAPISpec(baseUrl: string, caller: CallerProfile) {
  const paths: Record<string, any> = {};
  const toolsToExpose = caller.isOwner
    ? allTools
    : allTools.filter((t) => t.scope !== "private");

  for (const tool of toolsToExpose) {
    const isPaid = isToolPaymentRequired(tool, caller);
    const priceUSD = tool.priceUSD || 0;
    const isPrivate = tool.scope === "private";

    let badge = "PUBLIC FREE";
    if (caller.isOwner) {
      badge = "OWNER UNLIMITED";
    } else if (caller.isCurator) {
      badge = "CURATOR PRIVILEGED";
    } else if (isPrivate) {
      badge = "OWNER ONLY";
    } else if (isPaid) {
      badge = `PAID: $${priceUSD.toFixed(2)} USDC`;
    }

    paths[`/api/tools/${tool.name}`] = {
      post: {
        operationId: tool.name,
        summary: `[${badge}] ${tool.description}`,
        description: tool.description,
        requestBody: {
          required: Object.keys(tool.schema).length > 0,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: Object.fromEntries(
                  Object.entries(tool.schema).map(([key, schema]: [string, any]) => [
                    key,
                    {
                      type: schema._def?.typeName?.toLowerCase().replace("zod", "") || "string",
                      description: schema._def?.description || "",
                    },
                  ])
                ),
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Successful execution",
            content: {
              "application/json": {
                schema: { type: "object" },
              },
            },
          },
          "401": {
            description: "Unauthorized (Authentication required)",
          },
          "402": {
            description: "Payment Required (x402 Micropayment required for paid tool without membership)",
          },
          "403": {
            description: "Forbidden (Insufficient role privileges)",
          },
          "429": {
            description: "Too Many Requests (Role rate limit exceeded)",
          },
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Lokha.today Role-Based MCP Gateway",
      version: "2.0.0",
      description: `Role-Aware MCP Server for lokha.today. Active caller role: '${caller.role}'.`,
      "x-logo": {
        url: "https://lokha.today/logo-2.png",
        backgroundColor: "#07070c",
        altText: "Lokha Logo",
      },
      icon: "https://lokha.today/logo-2.png",
      contact: {
        name: "Lokha",
        url: "https://lokha.today",
        email: "hello@update.lokha.today",
      },
    },
    servers: [{ url: baseUrl }],
    paths,
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "Authorization",
        },
      },
    },
    security: [{ ApiKeyAuth: [] }],
  };
}
