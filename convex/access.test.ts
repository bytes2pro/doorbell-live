import { afterEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { booked, modules, newKey, openWorkshop, ring, ringAndSend, setup, TODAY, VISIT } from "./test.setup";

afterEach(() => vi.useRealTimers());

test("these are all the public functions, and none of them books without the owner", async () => {
  const open: string[] = [];
  for (const [path, load] of Object.entries(modules)) {
    if (path.includes("_generated") || path.includes("/lib/") || path.includes(".config.")) continue;
    for (const [name, value] of Object.entries((await load()) as Record<string, any>)) {
      if (value?.isPublic) open.push(`${path.slice(2, -3)}:${name}`);
    }
  }
  expect(open.sort()).toEqual([
    "auth:isAuthenticated", "auth:refreshSession", "auth:signInWithUsernamePassword", "auth:signOut", "auth:signUpWithUsernamePassword",
    "door:dontSend", "door:freeTimes", "door:front", "door:ring", "door:send", "door:sentToModel", "door:thread",
    "owner:approve", "owner:decline", "owner:diary", "owner:me", "owner:moveTime", "owner:tray",
  ]);
});

test("signed out, the owner's side gives nothing", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  const id = request!.id;
  expect(await t.query(api.owner.me)).toBeNull();
  await expect(t.query(api.owner.tray)).rejects.toThrow(/Sign in/);
  await expect(t.query(api.owner.diary, { today: TODAY })).rejects.toThrow(/Sign in/);
  await expect(t.mutation(api.owner.approve, { id, hash: request!.hash })).rejects.toThrow(/Sign in/);
  await expect(t.mutation(api.owner.decline, { id })).rejects.toThrow(/Sign in/);
  await expect(t.mutation(api.owner.moveTime, { id, slotId: "2027-01-11T11:30" })).rejects.toThrow(/Sign in/);
  await expect(t.withIdentity({ subject: "made-up-session" }).mutation(api.owner.approve, { id, hash: request!.hash })).rejects.toThrow();
  expect(await booked(t)).toHaveLength(0);
});

test("from outside, the diary is only a list of free times", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const free = await t.query(api.door.freeTimes, { slug: odile.slug, today: TODAY });
  expect(free.length).toBeGreaterThan(10);
  for (const id of free) expect(id).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  expect(free).not.toContain("2027-01-11T09:30");
  expect(await t.query(api.door.freeTimes, { slug: "no-such-door", today: TODAY })).toEqual([]);
  expect(await t.query(api.door.freeTimes, { slug: odile.slug, today: "all" })).toEqual([]);
});

test("one owner cannot see or decide another owner's requests", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const other = await openWorkshop(t, "other");
  await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  expect((await other.as.query(api.owner.tray)).waiting).toHaveLength(0);
  const id = request!.id;
  expect(await other.as.mutation(api.owner.approve, { id, hash: request!.hash })).toMatchObject({ code: "not_found" });
  expect(await other.as.mutation(api.owner.decline, { id })).toMatchObject({ code: "not_found" });
  expect(await other.as.mutation(api.owner.moveTime, { id, slotId: "2027-01-11T11:30" })).toMatchObject({ code: "not_found" });
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(1);
});

test("signing out ends the owner's access", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await odile.as.mutation(api.auth.signOut, { refreshToken: odile.refreshToken });
  await expect(odile.as.query(api.owner.tray)).rejects.toThrow(/Sign in/);
});

test("a visitor's key opens only that visitor's conversation", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const sam = await ring(t, odile.slug, VISIT);
  const stranger = await ring(t, odile.slug, "What are the rules?");
  const draft = sam.thread.draft!;
  expect(await t.query(api.door.thread, { key: newKey() })).toBeNull();
  expect(await t.query(api.door.thread, { key: "short" })).toBeNull();
  expect(JSON.stringify(stranger.thread)).not.toMatch(/Sam|sam@/);
  expect(await t.mutation(api.door.send, { key: stranger.key, id: draft.id, hash: draft.hash })).toMatchObject({ code: "not_human" });
  expect(await t.mutation(api.door.dontSend, { key: stranger.key, id: draft.id })).toMatchObject({ code: "not_found" });
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(0);
});

test("a visitor cannot use their Send on a request that is already the owner's", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { key } = await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  expect(await t.mutation(api.door.send, { key, id: request!.id, hash: request!.hash })).toMatchObject({ code: "not_found" });
  expect(await booked(t)).toHaveLength(0);
});

test("a visitor's Send covers one exact draft, once", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { key, thread } = await ring(t, odile.slug, VISIT);
  const { id, hash } = thread.draft!;
  expect(await t.mutation(api.door.send, { key, id, hash: "0".repeat(64) })).toMatchObject({ code: "changed" });
  expect(await t.mutation(api.door.send, { key, id, hash })).toEqual({ ok: true });
  expect(await t.mutation(api.door.send, { key, id, hash })).toMatchObject({ code: "used" });
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(1);
});

test("rings are limited per visitor", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const key = newKey();
  const codes: string[] = [];
  for (let i = 0; i < 9; i++) {
    const { outcome } = await ring(t, odile.slug, "What are the rules?", key);
    codes.push(outcome.ok ? "ok" : outcome.code);
  }
  expect(codes.slice(0, 6)).toEqual(Array(6).fill("ok"));
  expect(codes.at(-1)).toBe("slow_down");
});

test("new keys do not get around the limit on a door", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const codes: string[] = [];
  for (let i = 0; i < 44; i++) {
    const outcome = await t.mutation(api.door.ring, { slug: odile.slug, key: newKey(), text: "Hello", fooled: false });
    codes.push(outcome.ok ? "ok" : outcome.code);
  }
  expect(codes.filter((code) => code === "ok").length).toBeLessThanOrEqual(41);
  expect(codes.at(-1)).toBe("slow_down");
});
