/** Who is asking. Every public function starts here or returns only public data. */
import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** The signed-in owner's own desk, or null. The desk is never taken from an argument. */
export async function ownDesk(ctx: QueryCtx | MutationCtx): Promise<{ userId: Id<"users">; desk: Doc<"desks"> } | null> {
  const id = await getAuthUserId(ctx, components.auth);
  const userId = id === null ? null : ctx.db.normalizeId("users", id);
  if (userId === null) return null;
  const desk = await ctx.db
    .query("desks")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", userId))
    .unique();
  return desk && { userId, desk };
}

export async function requireOwner(ctx: QueryCtx | MutationCtx) {
  const own = await ownDesk(ctx);
  if (!own) throw new ConvexError({ code: "signed_out", message: "Sign in as the owner first." });
  return own;
}

/** A request in the owner's own tray. Another owner's request looks like none at all. */
export async function ownRequest(ctx: MutationCtx, desk: Doc<"desks">, id: Id<"proposals">): Promise<Doc<"proposals"> | null> {
  const row = await ctx.db.get("proposals", id);
  return row && row.gate === "owner" && row.deskId === desk._id ? row : null;
}

const KEY = /^[A-Za-z0-9_-]{43}$/;

/** A visitor's key is 32 random bytes. The database keeps only this hash of it. */
export async function hashKey(key: string): Promise<string | null> {
  if (!KEY.test(key)) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function ownConversation(ctx: QueryCtx | MutationCtx, key: string): Promise<Doc<"conversations"> | null> {
  const keyHash = await hashKey(key);
  if (!keyHash) return null;
  return await ctx.db
    .query("conversations")
    .withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash))
    .unique();
}

export const deskBySlug = (ctx: QueryCtx | MutationCtx, slug: string): Promise<Doc<"desks"> | null> =>
  ctx.db
    .query("desks")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
