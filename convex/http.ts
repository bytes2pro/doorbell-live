/**
 * The door for AI assistants: a small MCP server, one address per workshop, no account.
 *
 * An assistant can read the rules, prices and free times, and leave a draft. It gets back
 * a link. Its person opens the link, reads the exact request and presses Send.
 */
import { httpRouter } from "convex/server";
import { houseRules, priceList, TOOLS } from "../shared/tools";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { hashKey } from "./lib/access";
import { limits, SLOW_DOWN } from "./lib/limits";
import { handleMcp } from "./lib/mcp";
import type { ToolResult } from "./lib/mcp";

const PREFIX = "/mcp/";

const CHECK_REQUEST = {
  name: "check_request",
  description: "See what became of a request you drafted, with the visit_key you were given.",
  parameters: { type: "object", additionalProperties: false, required: ["visit_key"], properties: { visit_key: { type: "string" } } },
};
const TITLES: Record<string, string> = {
  get_house_rules: "House rules",
  get_price_list: "Price list",
  check_availability: "Free visit times",
  draft_request: "Draft a request",
  check_request: "Check a request",
};
const ASSISTANT_TOOLS = [...TOOLS, CHECK_REQUEST].map(({ name, description, parameters }) => ({
  name,
  title: TITLES[name],
  description: name === "draft_request" ? `${description} Give the visitor the review_url: only they can send it.` : description,
  inputSchema: parameters,
  annotations: { readOnlyHint: name !== "draft_request", destructiveHint: false, openWorldHint: false },
}));

const str = (value: unknown, max = 2000): string => (typeof value === "string" ? value.slice(0, max) : "");

function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function callTool(ctx: ActionCtx, slug: string, name: string, args: Record<string, unknown>): Promise<ToolResult | null> {
  switch (name) {
    case "get_house_rules":
      return { value: houseRules() };
    case "get_price_list":
      return { value: priceList() };
    case "check_availability": {
      const value = await ctx.runMutation(internal.desk.assistantFree, { slug, day: str(args.day, 20) || undefined, part: str(args.part, 20) || undefined });
      return { value, isError: "ok" in value };
    }
    case "draft_request": {
      const key = newKey();
      const value = await ctx.runMutation(internal.desk.assistantDraft, {
        slug,
        keyHash: (await hashKey(key))!,
        input: { kind: str(args.kind), name: str(args.name), contact: str(args.contact), message: str(args.message), slot_id: str(args.slot_id) || undefined },
      });
      if (!value.ok) return { value, isError: true };
      // After the #, so the key is never sent to the web server or written in its logs.
      return { value: { ...value, review_url: `${env.SITE_URL ?? ""}/d/${slug}#visit=${key}`, visit_key: key } };
    }
    case "check_request": {
      if (!(await limits.limit(ctx, "assistantCheck")).ok) return { value: { ok: false, reason: SLOW_DOWN }, isError: true };
      const keyHash = await hashKey(str(args.visit_key, 100));
      return { value: { status: keyHash ? await ctx.runQuery(internal.desk.assistantStatus, { keyHash }) : "There is no such request." } };
    }
    default:
      return null;
  }
}

/** Any origin may call: there are no cookies, and nothing here depends on who the browser is. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
  "Access-Control-Max-Age": "86400",
};

const http = httpRouter();

http.route({
  pathPrefix: PREFIX,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const slug = new URL(request.url).pathname.slice(PREFIX.length);
    const reply = await handleMcp(request, ASSISTANT_TOOLS, (name, args) => callTool(ctx, slug, name, args));
    return new Response(reply.body === null ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { ...CORS, ...(reply.body === null ? {} : { "Content-Type": "application/json" }) },
    });
  }),
});

http.route({
  pathPrefix: PREFIX,
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { status: 204, headers: CORS })),
});

export default http;
