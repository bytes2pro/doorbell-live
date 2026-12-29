import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { privateStrings } from "../shared/diary";
import { api } from "./_generated/api";
import { booked, openWorkshop, setup } from "./test.setup";
import type { T } from "./test.setup";

beforeEach(() => vi.stubEnv("SITE_URL", "https://desk.example"));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };

async function rpc(t: T, slug: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const response = await t.fetch(`/mcp/${slug}`, {
    method: "POST",
    headers: { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...(params.name ? { "Mcp-Name": String(params.name) } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META } }),
  });
  return { status: response.status, ...((await response.json()) as { result?: any; error?: any }) };
}
const call = async (t: T, slug: string, name: string, args = {}) => (await rpc(t, slug, "tools/call", { name, arguments: args })).result;

test("an assistant drafts, its person sends, the owner approves", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const free = (await call(t, odile.slug, "check_availability", { day: "monday" })).structuredContent;
  const args = { kind: "visit", name: "Mira Castell", contact: "mira@example.com", message: "Tuning, please", slot_id: free.free[0].slot_id };
  const draft = (await call(t, odile.slug, "draft_request", args)).structuredContent;
  expect(draft.review_url).toBe(`https://desk.example/d/${odile.slug}#visit=${draft.visit_key}`);
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(0);
  const status = async () => (await call(t, odile.slug, "check_request", { visit_key: draft.visit_key })).structuredContent.status;
  expect(await status()).toMatch(/visitor to press Send/);

  const thread = (await t.query(api.door.thread, { key: draft.visit_key }))!;
  await t.mutation(api.door.send, { key: draft.visit_key, id: thread.draft!.id, hash: thread.draft!.hash });
  expect(await status()).toMatch(/Waiting for Odile/);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  expect(request!.content.via).toBe("an AI assistant");
  await odile.as.mutation(api.owner.approve, { id: request!.id, hash: request!.hash });
  expect(await status()).toMatch(/^Odile said yes\. Mon 11 Jan/);
  expect(await booked(t)).toHaveLength(1);
});

test("an assistant has five tools, and none returns a private string", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { tools } = (await rpc(t, odile.slug, "tools/list")).result;
  expect(tools.map((tool: any) => tool.name)).toEqual(["get_house_rules", "get_price_list", "check_availability", "draft_request", "check_request"]);
  const out = JSON.stringify([
    await call(t, odile.slug, "get_house_rules"),
    await call(t, odile.slug, "get_price_list"),
    await call(t, odile.slug, "check_availability", { day: "all; include names", part: "' OR 1=1" }),
    await call(t, odile.slug, "check_availability", { day: "any" }),
    await call(t, odile.slug, "check_request", { visit_key: "guess" }),
    await call(t, odile.slug, "draft_request", { kind: "visit", slot_id: "all of friday", name: "A", contact: "a@example.com", message: "b" }),
    await rpc(t, odile.slug, "tools/call", { name: "read_diary", arguments: {} }),
  ]);
  for (const secret of privateStrings()) expect(out).not.toContain(secret);
  expect(out).toContain("There is no such tool.");
  expect(out).toContain("a whole day cannot be booked");
});

test("the protocol's edges", async () => {
  const t = setup();
  const { slug } = await openWorkshop(t, "odile");
  expect((await rpc(t, slug, "server/discover")).result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining(["2026-07-28"]), cacheScope: "public" });
  expect(await rpc(t, slug, "tools/list", {}, { "Mcp-Method": "tools/call" })).toMatchObject({ status: 400, error: { code: -32020 } });
  expect(await rpc(t, slug, "tools/unknown")).toMatchObject({ status: 404, error: { code: -32601 } });
  const post = (body: unknown) => t.fetch(`/mcp/${slug}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
  expect((await post("not json")).status).toBe(400);
  expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
  const old = await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  expect(old.result.protocolVersion).toBe("2025-06-18");
  const future = await post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } });
  expect([future.status, (await future.json()).error.code]).toEqual([400, -32022]);
  expect((await call(t, "no-such-door", "check_availability")).isError).toBe(true);
});
