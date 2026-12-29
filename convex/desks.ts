/** Opening a workshop, and keeping sample diaries full. */
import { ConvexError, v } from "convex/values";
import { dateOf, sampleVisits } from "../shared/diary";
import type { SampleVisit } from "../shared/diary";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { deskBySlug } from "./lib/access";
import { visitAt } from "./lib/diary";
import { limits } from "./lib/limits";

/** Fill the free times of a sample diary with made-up visits. Never touches a taken time. */
async function fillDiary(ctx: MutationCtx, deskId: Id<"desks">, visits: SampleVisit[]): Promise<void> {
  for (const visit of visits) {
    if (!(await visitAt(ctx, deskId, visit.slotId))) await ctx.db.insert("visits", { deskId, ...visit, bookedHere: false });
  }
}

/** Convex Auth calls this once per new owner. */
export const createOwner = internalMutation({
  args: { method: v.object({ name: v.literal("usernamePassword"), profile: v.object({}) }) },
  returns: v.id("users"),
  handler: async (ctx) => {
    const { ok } = await limits.limit(ctx, "newDesk");
    if (!ok) throw new ConvexError("Too many workshops were opened in the last hour. Try again later.");
    const ownerId = await ctx.db.insert("users", {});
    const slug = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
    const deskId = await ctx.db.insert("desks", { ownerId, slug });
    await fillDiary(ctx, deskId, sampleVisits(dateOf(Date.now())));
    return ownerId;
  },
});

/** Run from the command line, to give the front page's desk its name. */
export const rename = internalMutation({
  args: { from: v.string(), to: v.string() },
  returns: v.null(),
  handler: async (ctx, { from, to }) => {
    const desk = await deskBySlug(ctx, from);
    if (!desk) throw new Error("There is no such desk.");
    if (await deskBySlug(ctx, to)) throw new Error("That name is taken.");
    await ctx.db.patch("desks", desk._id, { slug: to });
    return null;
  },
});

/** Keeps the front page's sample diary full. */
export const topUpFrontPage = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const desk = await deskBySlug(ctx, "ferrand");
    // Only the far end, so no free time a visitor can see now is ever taken by the sample.
    if (desk) await fillDiary(ctx, desk._id, sampleVisits(dateOf(Date.now())).slice(-4));
    return null;
  },
});
