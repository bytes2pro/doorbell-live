/**
 * The Model Context Protocol over HTTP, for a server with tools and no sessions. It speaks
 * the stateless 2026-07-28 revision, and answers `initialize` for older clients.
 */

export interface ToolResult {
  value: unknown;
  isError?: boolean;
}

type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolResult | null>;
interface HttpReply {
  status: number;
  body: unknown;
}

const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const VERSION = "io.modelcontextprotocol/protocolVersion";
const SERVER = { name: "doorbell-live", title: "Doorbell front desk", version: "1.0.0" };
const ABOUT =
  "The front desk of a one-person piano workshop. Read free times and leave a draft request. The visitor must open the review_url and press Send, and the owner must approve, before anything is booked.";
const MAX_BODY = 20_000;

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export async function handleMcp(request: Request, tools: readonly unknown[], callTool: CallTool): Promise<HttpReply> {
  let id: unknown = null;
  const fail = (status: number, code: number, message: string, data?: unknown): HttpReply => ({
    status,
    body: { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } },
  });

  const text = await request.text();
  if (text.length > MAX_BODY) return fail(413, -32600, "The request is too large.");
  let message: Record<string, unknown>;
  try {
    message = object(JSON.parse(text));
  } catch {
    return fail(400, -32700, "The request is not JSON.");
  }
  const { method } = message;
  if (message.jsonrpc !== "2.0" || typeof method !== "string") return fail(400, -32600, "Send one JSON-RPC 2.0 request.");
  if (message.id === undefined) return { status: 202, body: null };
  if (typeof message.id !== "string" && typeof message.id !== "number") return fail(400, -32600, "The id must be a string or a number.");
  id = message.id;

  const params = object(message.params);
  const version = object(params._meta)[VERSION];
  const modern = version !== undefined;
  if (modern) {
    if (version !== MODERN) {
      return fail(400, -32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: String(version) });
    }
    const headers: [string, unknown][] = [["MCP-Protocol-Version", version], ["Mcp-Method", method]];
    if (method === "tools/call") headers.push(["Mcp-Name", params.name]);
    const wrong = headers.find(([name, value]) => request.headers.get(name) !== value);
    if (wrong) return fail(400, -32020, `The ${wrong[0]} header must match the request.`);
  }

  const done = (result: Record<string, unknown>): HttpReply => ({
    status: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result: modern ? { resultType: "complete", ...result, _meta: { "io.modelcontextprotocol/serverInfo": SERVER } } : result,
    },
  });
  const cache = modern ? { ttlMs: 3_600_000, cacheScope: "public" } : {};

  switch (method) {
    case "server/discover":
      return done({ supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, instructions: ABOUT, ttlMs: 3_600_000, cacheScope: "public" });
    case "initialize": {
      const asked = String(params.protocolVersion);
      return done({ protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: ABOUT });
    }
    case "ping":
      return done({});
    case "tools/list":
      return done({ tools, ...cache });
    case "tools/call": {
      const result = await callTool(String(params.name), object(params.arguments));
      if (!result) return fail(modern ? 400 : 200, -32602, "There is no such tool.");
      return done({
        content: [{ type: "text", text: JSON.stringify(result.value) }],
        structuredContent: result.value,
        isError: result.isError ?? false,
      });
    }
    default:
      return fail(modern ? 404 : 200, -32601, "There is no such method.");
  }
}
