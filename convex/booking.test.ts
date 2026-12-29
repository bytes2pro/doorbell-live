import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { booked, NOW, openWorkshop, ring, ringAndSend, rows, settle, setup, TODAY, VISIT } from "./test.setup";

afterEach(() => vi.useRealTimers());

test("a ring becomes a draft, then a request, then a booking, with a person at each step", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { key, thread } = await ring(t, odile.slug, VISIT);
  expect(thread.thinking).toBe(false);
  expect(thread.draft?.content).toMatchObject({ kind: "visit", name: "Sam Okafor", contact: "sam@example.com" });
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(0);

  expect(await t.mutation(api.door.send, { key, id: thread.draft!.id, hash: thread.draft!.hash })).toEqual({ ok: true });
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  expect(await booked(t)).toHaveLength(0);

  expect(await odile.as.mutation(api.owner.approve, { id: request!.id, hash: request!.hash })).toEqual({ ok: true });
  expect(await booked(t)).toMatchObject([{ who: "Sam Okafor", slotId: request!.content.slot_id }]);
  const after = await t.query(api.door.thread, { key });
  expect(after!.messages.at(-1)).toMatchObject({ kind: "decided", text: `Yes to your visit on ${request!.when}.` });
  const diary = await odile.as.query(api.owner.diary, { today: TODAY });
  expect(diary.free.some((slot) => slot.slot_id === request!.content.slot_id)).toBe(false);
});

test("an approval works once", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  const press = { id: request!.id, hash: request!.hash };
  expect(await odile.as.mutation(api.owner.approve, press)).toEqual({ ok: true });
  expect(await odile.as.mutation(api.owner.approve, press)).toMatchObject({ ok: false, code: "used" });
  expect(await odile.as.mutation(api.owner.decline, { id: request!.id })).toMatchObject({ ok: false, code: "used" });
  expect(await booked(t)).toHaveLength(1);
  expect((await rows(t, "approvals")).filter((a) => a.proposal === request!.id)).toHaveLength(1);
});

test("two presses at the same moment book once", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  const press = { id: request!.id, hash: request!.hash };
  const results = await Promise.all([odile.as.mutation(api.owner.approve, press), odile.as.mutation(api.owner.approve, press)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(await booked(t)).toHaveLength(1);
});

test("two people ask for one time: one is booked, the other cannot be", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  await ringAndSend(t, odile.slug, VISIT.replace("Sam Okafor", "Mira Castell").replace("sam@", "mira@"));
  const { waiting } = await odile.as.query(api.owner.tray);
  expect(waiting).toHaveLength(2);
  expect(waiting[0]!.content.slot_id).toBe(waiting[1]!.content.slot_id);

  const results = await Promise.all(waiting.map(({ id, hash }) => odile.as.mutation(api.owner.approve, { id, hash })));
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toMatchObject({ code: "taken" });
  expect(await booked(t)).toHaveLength(1);

  // The other request stays in the tray, marked, and can be moved to another time.
  const [left] = (await odile.as.query(api.owner.tray)).waiting;
  expect(left!.taken).toBe(true);
  const { free } = await odile.as.query(api.owner.diary, { today: TODAY });
  expect(await odile.as.mutation(api.owner.moveTime, { id: left!.id, slotId: free[0]!.slot_id })).toEqual({ ok: true });
  const [moved] = (await odile.as.query(api.owner.tray)).waiting;
  expect(await odile.as.mutation(api.owner.approve, { id: moved!.id, hash: moved!.hash })).toEqual({ ok: true });
  const slots = (await booked(t)).map((visit) => visit.slotId);
  expect(new Set(slots).size).toBe(2);
});

test("changing the time voids the fingerprint she had read", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  const [before] = (await odile.as.query(api.owner.tray)).waiting;
  const { free } = await odile.as.query(api.owner.diary, { today: TODAY });
  const other = free.find((slot) => slot.slot_id !== before!.content.slot_id)!;
  await odile.as.mutation(api.owner.moveTime, { id: before!.id, slotId: other.slot_id });
  expect(await odile.as.mutation(api.owner.approve, { id: before!.id, hash: before!.hash })).toMatchObject({ ok: false, code: "changed" });
  expect(await booked(t)).toHaveLength(0);
  const [after] = (await odile.as.query(api.owner.tray)).waiting;
  expect(after).toMatchObject({ revision: 2, when: other.label });
  expect(await odile.as.mutation(api.owner.moveTime, { id: before!.id, slotId: "2027-01-11T09:30" })).toMatchObject({ code: "taken" });
});

test("content changed behind the gate's back is not booked", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  await t.run((ctx) => ctx.db.patch("proposals", request!.id, { content: { ...request!.content, message: "Something else" } }));
  expect(await odile.as.mutation(api.owner.approve, { id: request!.id, hash: request!.hash })).toMatchObject({ ok: false, code: "changed" });
  expect(await booked(t)).toHaveLength(0);
});

test("a request expires after two days, even if the timer never runs", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { key } = await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  vi.setSystemTime(NOW + 48 * 3_600_000 + 60_000);
  expect(await odile.as.mutation(api.owner.approve, { id: request!.id, hash: request!.hash })).toMatchObject({ ok: false, code: "expired" });
  expect(await booked(t)).toHaveLength(0);
  await t.mutation(internal.desk.expire, { id: request!.id });
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(0);
  expect((await t.query(api.door.thread, { key }))!.messages.at(-1)!.text).toMatch(/did not answer within two days/);
});

test("a draft expires after an hour", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { key, thread } = await ring(t, odile.slug, VISIT);
  vi.setSystemTime(NOW + 3_700_000);
  expect(await t.mutation(api.door.send, { key, id: thread.draft!.id, hash: thread.draft!.hash })).toMatchObject({ ok: false, code: "expired" });
  expect((await odile.as.query(api.owner.tray)).waiting).toHaveLength(0);
});

test("a declined request stays declined, and the visitor is told", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  const { key } = await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  expect(await odile.as.mutation(api.owner.decline, { id: request!.id })).toEqual({ ok: true });
  expect(await odile.as.mutation(api.owner.approve, { id: request!.id, hash: request!.hash })).toMatchObject({ code: "declined" });
  expect((await t.query(api.door.thread, { key }))!.messages.at(-1)!.text).toMatch(/^No to your visit/);
});

test("old visits are forgotten, new ones are kept", async () => {
  const t = setup();
  const odile = await openWorkshop(t, "odile");
  await ringAndSend(t, odile.slug);
  const [request] = (await odile.as.query(api.owner.tray)).waiting;
  await odile.as.mutation(api.owner.approve, { id: request!.id, hash: request!.hash });
  await t.mutation(internal.cleanup.forget, {});
  expect(await booked(t)).toHaveLength(1);
  vi.setSystemTime(NOW + 22 * 86_400_000);
  await t.mutation(internal.cleanup.forget, {});
  await settle(t);
  for (const table of ["conversations", "messages", "proposals", "approvals", "modelCalls"] as const) expect(await rows(t, table)).toHaveLength(0);
  expect(await booked(t)).toHaveLength(0);
});
