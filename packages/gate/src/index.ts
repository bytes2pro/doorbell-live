/**
 * approval-gate: a proposal gets an id and a hash of its exact content, and only a
 * human approval of that exact hash can release it, once, before it expires.
 *
 * No dependencies. Runs in a browser or in Node 20+ (Web Crypto).
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type ProposalStatus = "pending" | "approved" | "released" | "declined" | "expired";

export interface Proposal {
  readonly id: string;
  readonly kind: string;
  /** A frozen private copy. Changing the object you passed in changes nothing. */
  readonly content: Json;
  /** SHA-256 of the canonical JSON of {id, kind, content}. */
  readonly hash: string;
  readonly revision: number;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly status: ProposalStatus;
}

export interface Receipt {
  readonly proposalId: string;
  readonly kind: string;
  readonly hash: string;
  readonly content: Json;
  readonly approvedAt: number;
  readonly releasedAt: number;
}

export interface GateEvent {
  readonly at: number;
  readonly type: "proposed" | "revised" | "approved" | "released" | "declined" | "expired" | "refused";
  readonly proposalId: string;
  readonly hash: string;
  readonly detail?: string;
}

export type GateErrorCode =
  | "not_found"
  | "not_human"
  | "changed"
  | "not_approved"
  | "expired"
  | "used"
  | "declined"
  | "invalid";

export class GateError extends Error {
  readonly code: GateErrorCode;
  constructor(code: GateErrorCode, message: string) {
    super(message);
    this.name = "GateError";
    this.code = code;
  }
}

/** Says whether `evidence` proves that a person approved. */
export type VerifyHuman = (evidence: unknown) => boolean;

export interface GateOptions {
  /** How long a proposal can wait for a decision. Default 72 hours. */
  proposalTtlMs?: number;
  /** How long an approval stays usable. Default 5 minutes. */
  approvalTtlMs?: number;
  /** Default: a trusted DOM click or submit that is being dispatched right now. */
  verifyHuman?: VerifyHuman;
  now?: () => number;
  randomId?: () => string;
  /** Called after every change, for persistence or rendering. */
  onChange?: (event: GateEvent) => void;
}

/** What code that drafts may hold: it can propose and look, and nothing else. */
export interface Proposer {
  propose(kind: string, content: unknown): Promise<Proposal>;
  get(id: string): Proposal | undefined;
}

export interface Gate extends Proposer {
  list(): Proposal[];
  /** Replace the content. Any approval of the old content is void. */
  revise(id: string, content: unknown): Promise<Proposal>;
  /** `seenHash` is the hash the person was shown. */
  approve(id: string, seenHash: string, evidence: unknown): Promise<Proposal>;
  decline(id: string, reason?: string): Proposal;
  /** `content` is what is about to be carried out. It must be what was approved. */
  release(id: string, content: unknown): Promise<Receipt>;
  events(): GateEvent[];
  /** A view that cannot approve, revise, decline or release. */
  proposer(): Proposer;
  snapshot(): GateSnapshot;
  restore(snapshot: GateSnapshot): void;
}

export interface GateSnapshot {
  version: 1;
  proposals: Proposal[];
  events: GateEvent[];
}

interface Record_ {
  proposal: Proposal;
  approvedAt?: number;
  approvalExpiresAt?: number;
}

const MAX_BYTES = 16_384;
const MAX_DEPTH = 12;
const MAX_EVENTS = 500;

/**
 * JSON with sorted object keys, so equal content always gives the same text. It refuses
 * anything JSON would silently drop or change, because what is hashed must be exactly
 * what is carried out.
 */
export function canonicalJson(value: unknown): string {
  const walk = (node: unknown, depth: number): string => {
    if (depth > MAX_DEPTH) throw new GateError("invalid", "Content is nested too deeply.");
    if (node === null || typeof node === "boolean" || typeof node === "string") return JSON.stringify(node);
    if (typeof node === "number") {
      if (!Number.isFinite(node)) throw new GateError("invalid", "Numbers must be finite.");
      return JSON.stringify(node);
    }
    if (Array.isArray(node)) return `[${node.map((item) => walk(item, depth + 1)).join(",")}]`;
    if (typeof node === "object") {
      const proto = Object.getPrototypeOf(node);
      if (proto !== Object.prototype && proto !== null) {
        throw new GateError("invalid", "Content must be plain objects, arrays and primitives.");
      }
      const entries = Object.keys(node as object)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${walk((node as Record<string, unknown>)[key], depth + 1)}`);
      return `{${entries.join(",")}}`;
    }
    throw new GateError("invalid", `Content cannot hold a ${typeof node}.`);
  };
  const text = walk(value, 0);
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw new GateError("invalid", "Content is too large.");
  return text;
}

export async function fingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A short form of a hash for people to compare: "3f9a 0c1d". */
export function shortHash(hash: string): string {
  return `${hash.slice(0, 4)} ${hash.slice(4, 8)}`;
}

const usedEvents = new WeakSet<object>();

/**
 * True only for a click or submit the browser itself raised from a person's input,
 * while its handler is running, and only once per event. A script's element.click()
 * or new Event() has isTrusted false.
 */
export function isTrustedGesture(evidence: unknown): boolean {
  if (typeof Event === "undefined" || typeof evidence !== "object" || evidence === null) return false;
  if (usedEvents.has(evidence)) return false;
  let type: unknown;
  let phase: unknown;
  try {
    // These getters throw for anything that is not a real Event, such as a look-alike.
    type = Object.getOwnPropertyDescriptor(Event.prototype, "type")?.get?.call(evidence);
    phase = Object.getOwnPropertyDescriptor(Event.prototype, "eventPhase")?.get?.call(evidence);
  } catch {
    return false;
  }
  const trusted = (evidence as Event).isTrusted === true;
  const ok = trusted && phase !== 0 && (type === "click" || type === "submit");
  if (ok) usedEvents.add(evidence);
  return ok;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

export function createGate(options: GateOptions = {}): Gate {
  const now = options.now ?? (() => Date.now());
  const randomId = options.randomId ?? (() => crypto.randomUUID());
  const verifyHuman = options.verifyHuman ?? isTrustedGesture;
  const proposalTtl = options.proposalTtlMs ?? 72 * 3_600_000;
  const approvalTtl = options.approvalTtlMs ?? 5 * 60_000;
  const records = new Map<string, Record_>();
  let log: GateEvent[] = [];

  function note(type: GateEvent["type"], proposal: Proposal, detail?: string): void {
    const event: GateEvent = Object.freeze({
      at: now(),
      type,
      proposalId: proposal.id,
      hash: proposal.hash,
      ...(detail ? { detail } : {}),
    });
    log.push(event);
    if (log.length > MAX_EVENTS) log = log.slice(-MAX_EVENTS);
    options.onChange?.(event);
  }

  function set(record: Record_, changes: Partial<Proposal>): Proposal {
    record.proposal = Object.freeze({ ...record.proposal, ...changes });
    return record.proposal;
  }

  function lookup(id: string): Record_ {
    const record = records.get(id);
    if (!record) throw new GateError("not_found", "There is no such proposal.");
    expire(record);
    return record;
  }

  function expire(record: Record_): void {
    const { status, expiresAt } = record.proposal;
    if ((status === "pending" || status === "approved") && now() >= expiresAt) {
      note("expired", set(record, { status: "expired" }));
    }
  }

  function refuse(record: Record_, code: GateErrorCode, message: string): never {
    note("refused", record.proposal, message);
    throw new GateError(code, message);
  }

  function requireOpen(record: Record_): void {
    const { status } = record.proposal;
    if (status === "released") refuse(record, "used", "This was already carried out once.");
    if (status === "declined") refuse(record, "declined", "This was declined.");
    if (status === "expired") refuse(record, "expired", "This waited too long and expired.");
  }

  async function build(id: string, kind: string, content: unknown) {
    const text = canonicalJson(content);
    const copy = deepFreeze(JSON.parse(text) as Json);
    return { copy, hash: await fingerprint({ id, kind, content: copy }) };
  }

  const gate: Gate = {
    async propose(kind, content) {
      if (typeof kind !== "string" || !kind) throw new GateError("invalid", "A proposal needs a kind.");
      const id = randomId();
      const { copy, hash } = await build(id, kind, content);
      const createdAt = now();
      const proposal: Proposal = Object.freeze({
        id,
        kind,
        content: copy,
        hash,
        revision: 1,
        createdAt,
        expiresAt: createdAt + proposalTtl,
        status: "pending",
      });
      records.set(id, { proposal });
      note("proposed", proposal);
      return proposal;
    },

    get(id) {
      const record = records.get(id);
      if (record) expire(record);
      return record?.proposal;
    },

    list() {
      records.forEach(expire);
      return Array.from(records.values(), (record) => record.proposal);
    },

    async revise(id, content) {
      const before = lookup(id);
      requireOpen(before);
      const { copy, hash } = await build(id, before.proposal.kind, content);
      const record = lookup(id);
      requireOpen(record);
      delete record.approvedAt;
      delete record.approvalExpiresAt;
      const proposal = set(record, {
        content: copy,
        hash,
        revision: record.proposal.revision + 1,
        status: "pending",
      });
      note("revised", proposal);
      return proposal;
    },

    async approve(id, seenHash, evidence) {
      // Checked first and synchronously: a DOM event is only "live" during its handler.
      const human = verifyHuman(evidence);
      const record = lookup(id);
      if (!human) refuse(record, "not_human", "Only a person can approve, by pressing the button.");
      requireOpen(record);
      if (seenHash !== record.proposal.hash) {
        refuse(record, "changed", "It changed after you read it. Read it again, then approve.");
      }
      record.approvedAt = now();
      record.approvalExpiresAt = record.approvedAt + approvalTtl;
      const proposal = set(record, { status: "approved" });
      note("approved", proposal);
      return proposal;
    },

    decline(id, reason) {
      const record = lookup(id);
      requireOpen(record);
      const proposal = set(record, { status: "declined" });
      note("declined", proposal, reason);
      return proposal;
    },

    async release(id, content) {
      const kind = lookup(id).proposal.kind;
      const offered = await fingerprint({ id, kind, content });
      // Everything from here is synchronous, so two calls cannot both pass.
      const record = lookup(id);
      requireOpen(record);
      const { approvedAt, approvalExpiresAt } = record;
      if (record.proposal.status !== "approved" || approvedAt === undefined || approvalExpiresAt === undefined) {
        refuse(record, "not_approved", "Nobody has approved this.");
      }
      if (now() >= approvalExpiresAt) {
        delete record.approvedAt;
        delete record.approvalExpiresAt;
        set(record, { status: "pending" });
        refuse(record, "expired", "The approval is too old. Approve it again.");
      }
      if (offered !== record.proposal.hash) {
        refuse(record, "changed", "What is about to run is not what was approved.");
      }
      const proposal = set(record, { status: "released" });
      note("released", proposal);
      return Object.freeze({
        proposalId: id,
        kind: proposal.kind,
        hash: proposal.hash,
        content: proposal.content,
        approvedAt,
        releasedAt: now(),
      });
    },

    events() {
      return log.slice();
    },

    proposer() {
      return Object.freeze({
        propose: (kind: string, content: unknown) => gate.propose(kind, content),
        get: (id: string) => gate.get(id),
      });
    },

    snapshot() {
      return { version: 1, proposals: gate.list(), events: log.slice() };
    },

    restore(snapshot) {
      records.clear();
      for (const saved of snapshot.proposals) {
        // An approval never survives a reload: it has to be given again.
        const status: ProposalStatus = saved.status === "approved" ? "pending" : saved.status;
        records.set(saved.id, {
          proposal: Object.freeze({ ...saved, status, content: deepFreeze(saved.content) }),
        });
      }
      log = snapshot.events.slice();
    },
  };

  return Object.freeze(gate);
}
