/**
 * The approval gate, kept in rows. The gate library makes every decision; this file only
 * turns a row into a proposal and back. Each approval is given and used inside one
 * mutation, so it either books once or changes nothing.
 */
import { createGate, GateError } from "../../packages/gate/src/index";
import type { Json, Proposal, Receipt } from "../../packages/gate/src/index";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export type Content = Doc<"proposals">["content"];

/** A draft waits an hour for the visitor. A request waits two days for the owner. */
export const TTL = { visitor: 60 * 60_000, owner: 48 * 60 * 60_000 } as const;
const KIND = { visitor: "send", owner: "request" } as const;

export type Refused = { ok: false; code: string; reason: string };
export const refused = (code: string, reason: string): Refused => ({ ok: false, code, reason });

function gateFor(row: Doc<"proposals">, person?: string) {
  const gate = createGate({ verifyHuman: (evidence) => person !== undefined && evidence === person });
  const proposal: Proposal = {
    id: row.proposalId,
    kind: row.kind,
    // A copy, because the gate freezes what it is given.
    content: { ...row.content } as Json,
    hash: row.hash,
    revision: row.revision,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    status: row.status,
  };
  gate.restore({ version: 1, proposals: [proposal], events: [] });
  return gate;
}

/** Put content in front of a person. */
export async function propose(
  ctx: MutationCtx,
  gate: "visitor" | "owner",
  where: { deskId: Id<"desks">; conversationId: Id<"conversations"> },
  content: Content,
): Promise<{ hash: string }> {
  const made = await createGate({ proposalTtlMs: TTL[gate] }).propose(KIND[gate], content);
  const id = await ctx.db.insert("proposals", {
    ...where,
    gate,
    proposalId: made.id,
    kind: made.kind,
    content,
    hash: made.hash,
    revision: made.revision,
    createdAt: made.createdAt,
    expiresAt: made.expiresAt,
    status: "pending",
  });
  await ctx.scheduler.runAt(made.expiresAt, internal.desk.expire, { id });
  return { hash: made.hash };
}

/**
 * One approval, given and used. `person` is who the server knows may decide, `caller` is
 * who asked. Nothing is written here, so a refusal leaves everything as it was.
 */
export async function approveOnce(
  row: Doc<"proposals">,
  seenHash: string,
  caller: string,
  person: string,
): Promise<{ ok: true; receipt: Receipt } | Refused> {
  try {
    const gate = gateFor(row, person);
    await gate.approve(row.proposalId, seenHash, caller);
    return { ok: true, receipt: await gate.release(row.proposalId, row.content) };
  } catch (error) {
    return fromGate(error);
  }
}

/** Write down that it was used. Call in the same mutation as `approveOnce`. */
export async function recordApproval(
  ctx: MutationCtx,
  row: Doc<"proposals">,
  receipt: Receipt,
  by: Id<"users"> | Id<"conversations">,
): Promise<void> {
  await ctx.db.patch("proposals", row._id, { status: "released", decidedAt: receipt.releasedAt });
  await ctx.db.insert("approvals", { proposal: row._id, by, hash: receipt.hash, approvedAt: receipt.approvedAt });
}

/** New content, new fingerprint. Whatever anybody read before no longer approves it. */
export async function revise(ctx: MutationCtx, row: Doc<"proposals">, content: Content): Promise<{ ok: true } | Refused> {
  try {
    const next = await gateFor(row).revise(row.proposalId, content);
    await ctx.db.patch("proposals", row._id, { content, hash: next.hash, revision: next.revision });
    return { ok: true };
  } catch (error) {
    return fromGate(error);
  }
}

export async function decline(ctx: MutationCtx, row: Doc<"proposals">): Promise<{ ok: true } | Refused> {
  try {
    gateFor(row).decline(row.proposalId);
    await ctx.db.patch("proposals", row._id, { status: "declined", decidedAt: Date.now() });
    return { ok: true };
  } catch (error) {
    return fromGate(error);
  }
}

function fromGate(error: unknown): Refused {
  if (error instanceof GateError) return refused(error.code, error.message);
  throw error;
}
