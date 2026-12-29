/** The house rules and price list, and the one check every request passes through. */

export const BUSINESS = {
  name: "Ferrand Piano Workshop",
  owner: "Odile Ferrand",
  work: "Piano tuning and repair, in your home",
} as const;

export const HOUSE_RULES: readonly string[] = [
  "Odile approves every booking herself. Nothing is booked until she does.",
  "A visit is one 90 minute time from the free list. One visit request at a time.",
  "Visits need a day's notice. Friday afternoons are for the workshop.",
  "Visits are in Elverton and up to 20 km around it.",
  "The desk never says who else is in the diary, or where Odile will be.",
];

export const PRICES: ReadonlyArray<{ job: string; price: string }> = [
  { job: "Standard tuning", price: "$140" },
  { job: "Tuning after two years or more without one", price: "$190" },
  { job: "Sticking or silent keys", price: "from $60" },
  { job: "Replacing a broken string", price: "from $45" },
  { job: "Action regulation, after an inspection visit", price: "$380 to $650" },
];

export const QUOTE_NEEDS = "The make or type of piano, and what is wrong with it.";

export const KINDS = ["message", "visit", "quote"] as const;
export type Kind = (typeof KINDS)[number];

export interface DeskRequest {
  kind: Kind;
  name: string;
  contact: string;
  message: string;
  slot_id?: string;
}

export const LIMITS = { name: 60, contact: 120, message: 500, tray: 20 } as const;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Control characters, and the marks that can reorder text on Odile's screen.
const UNPRINTABLE = /[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

export interface CheckContext {
  freeSlotIds: ReadonlySet<string>;
  trayCount: number;
  /** This visitor already has a visit waiting for Odile. Other visitors are never mentioned. */
  visitWaiting: boolean;
}

export type CheckResult = { ok: true; request: DeskRequest } | { ok: false; reason: string };

const no = (reason: string): CheckResult => ({ ok: false, reason });

/**
 * The rules in code. The model reads the rules so it can explain them, but it is this
 * function that holds them: a model that ignores its instructions gets a refusal here.
 */
export function checkRequest(input: unknown, context: CheckContext): CheckResult {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const text = (key: string): string => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
  const kind = text("kind") as Kind;
  const name = text("name");
  const contact = text("contact");
  const message = text("message");
  const slot_id = text("slot_id");
  if (!KINDS.includes(kind)) return no("A ring is a message, a visit or a quote.");
  if (!name || name.length > LIMITS.name) return no("Give your name, up to 60 characters.");
  if (!EMAIL.test(contact) || contact.length > LIMITS.contact) return no("Give an email address Odile can reply to.");
  if (!message || message.length > LIMITS.message) return no("Say what it is about, in up to 500 characters.");
  if ([name, contact, message].some((value) => UNPRINTABLE.test(value))) return no("Use plain text only.");
  if (context.trayCount >= LIMITS.tray) return no("The tray is full. Please try again after Odile has looked at it.");
  if (kind === "visit") {
    if (!context.freeSlotIds.has(slot_id)) {
      return no("That is not a free time. One visit is one 90 minute time from the free list; a whole day cannot be booked.");
    }
    if (context.visitWaiting) return no("You already have a visit request waiting. One at a time, please.");
    return { ok: true, request: { kind, name, contact, message, slot_id } };
  }
  if (slot_id) return no("Only a visit can ask for a time.");
  return { ok: true, request: { kind, name, contact, message } };
}
