import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/** Exactly what the owner approves. Its SHA-256 fingerprint covers every field. */
export const requestContent = v.object({
  kind: v.union(v.literal("message"), v.literal("visit"), v.literal("quote")),
  name: v.string(),
  contact: v.string(),
  message: v.string(),
  slot_id: v.optional(v.string()),
  via: v.string(),
});

export const messageKind = v.union(
  v.literal("visitor"),
  v.literal("desk"),
  v.literal("refused"),
  v.literal("sent"),
  v.literal("decided"),
  v.literal("error"),
);

/** What a person's press comes back with. A "no" is an answer, not an exception. */
export const outcome = v.union(
  v.object({ ok: v.literal(true) }),
  v.object({ ok: v.literal(false), code: v.string(), reason: v.string() }),
);

export default defineSchema({
  users: defineTable({}),

  /** One workshop per owner. */
  desks: defineTable({ ownerId: v.id("users"), slug: v.string() })
    .index("by_ownerId", ["ownerId"])
    .index("by_slug", ["slug"]),

  /** The private diary. One row per taken time. Only the owner's own query returns it. */
  visits: defineTable({
    deskId: v.id("desks"),
    slotId: v.string(),
    who: v.string(),
    what: v.string(),
    where: v.string(),
    note: v.string(),
    bookedHere: v.boolean(),
  }).index("by_deskId_and_slotId", ["deskId", "slotId"]),

  /** One visitor's talk with the desk. The visitor's browser holds the key; only its hash is here. */
  conversations: defineTable({
    deskId: v.id("desks"),
    keyHash: v.string(),
    via: v.string(),
    turn: v.number(),
    thinking: v.boolean(),
    lastActivityAt: v.number(),
  })
    .index("by_keyHash", ["keyHash"])
    .index("by_lastActivityAt", ["lastActivityAt"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    kind: messageKind,
    text: v.string(),
    note: v.optional(v.string()),
  }).index("by_conversationId", ["conversationId"]),

  /** Both gates: "visitor" holds a draft until Send, "owner" holds a request until Approve. */
  proposals: defineTable({
    deskId: v.id("desks"),
    conversationId: v.id("conversations"),
    gate: v.union(v.literal("visitor"), v.literal("owner")),
    proposalId: v.string(),
    kind: v.string(),
    content: requestContent,
    hash: v.string(),
    revision: v.number(),
    createdAt: v.number(),
    expiresAt: v.number(),
    status: v.union(v.literal("pending"), v.literal("released"), v.literal("declined"), v.literal("expired")),
    decidedAt: v.optional(v.number()),
  })
    .index("by_deskId_and_gate_and_status", ["deskId", "gate", "status"])
    .index("by_deskId_and_gate_and_decidedAt", ["deskId", "gate", "decidedAt"])
    .index("by_conversationId_and_gate_and_status", ["conversationId", "gate", "status"]),

  /** One row per approval, written in the same transaction that used it. */
  approvals: defineTable({
    proposal: v.id("proposals"),
    by: v.union(v.id("users"), v.id("conversations")),
    hash: v.string(),
    approvedAt: v.number(),
  }).index("by_proposal", ["proposal"]),

  /** The exact body of recent model requests, so a visitor can search them. */
  modelCalls: defineTable({
    conversationId: v.id("conversations"),
    model: v.string(),
    body: v.string(),
  }).index("by_conversationId", ["conversationId"]),
});
