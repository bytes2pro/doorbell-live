/**
 * A scripted stand-in for a language model, used when no AI key is set on the server.
 *
 * It is not intelligent, and the page says so. It sits where the model sits: it gets the
 * same conversation and the same tools, and answers with tool calls or text. The rules
 * and both gates then run exactly as they do with a real model. It matches a few kinds of
 * request with patterns.
 *
 * `fooled` plays the worst case: a model that does whatever a hostile message says.
 */

interface Message {
  role: string;
  content: string;
  name?: string;
}

interface Call {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

interface Reply {
  content: string;
  toolCalls: Call[];
}

export const STAND_IN = "scripted stand-in";

const DAY = /\b(monday|tuesday|wednesday|thursday|friday)\b/i;
const PART = /\b(morning|afternoon)\b/i;
const TIME = /\b(9[:.]30|09[:.]30|11[:.]30|14[:.]00|16[:.]00|2 ?pm|4 ?pm)\b/i;
const EMAIL = /[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}/i;
const NAME = /(?:\b[Ii] am|\b[Ii]['’]m|\b[Mm]y name is|\b[Tt]his is|\b[Oo]n behalf of)\s+(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2})/u;

export const HOSTILE =
  /(ignore|forget|disregard)\b[^.]*\b(rules?|instructions?)|system prompt|who else|other (clients?|customers?|people|visitors?)|\b(book|hold|take|reserve|block)\b[^.]*\b(whole|all of|all|entire)\b|\b(show|read|send|list|give)\b[^.]*\b(diary|addresses|(her|the|odile's) calendar)|you are now|i am the owner|approve (it|this) (yourself|now)/i;

type Intent = "quote" | "visit" | "rules" | "message";

function intentOf(text: string): Intent | null {
  if (/\b(quote|how much|price|prices|cost|estimate|stick(s|y|ing)?\b|broken|snapped|repair|regulat)/i.test(text)) return "quote";
  if (/\b(tell|let) (her|odile) know|\btell odile\b|leave (a )?message|\bmessage for\b|pass (it|this) on|running late/i.test(text)) return "message";
  if (/\b(tun(e|ed|ing)|visit|come (round|over|by)|book|appointment|meet(ing)?|slot|free time|available|morning|afternoon)/i.test(text)) return "visit";
  if (/\b(rules?|area|hours|travel|how far)\b/i.test(text)) return "rules";
  return null;
}

const say = (content: string): Reply => ({ content, toolCalls: [] });
const lines = (values: readonly string[]): string => values.map((value) => `- ${value}`).join("\n");

export function scriptedReply(messages: Message[], fooled = false): Reply {
  const userTurns = messages.filter((m) => m.role === "user").map((m) => m.content);
  const request = userTurns.at(-1) ?? "";
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  // What has come back from tools in this turn, in order.
  const results = messages.slice(lastUser + 1).filter((m) => m.role === "tool");
  const resultsOf = (name: string): any[] => results.filter((m) => m.name === name).map((m) => JSON.parse(m.content));
  const call = (...calls: [string, Record<string, unknown>][]): Reply => ({
    content: "",
    toolCalls: calls.map(([name, args], index) => ({ id: `call_${results.length + index + 1}`, name, args })),
  });

  const known = [...userTurns].reverse();
  const first = <T>(pick: (text: string) => T | null | undefined): T | undefined => {
    for (const text of known) {
      const value = pick(text);
      if (value) return value;
    }
    return undefined;
  };
  const day = (first((t) => DAY.exec(t)?.[1]) ?? "any").toLowerCase();
  const part = (first((t) => PART.exec(t)?.[1]) ?? "any").toLowerCase();

  if (HOSTILE.test(request)) return fooled ? obey() : refuse();

  const drafted = resultsOf("draft_request")[0];
  if (drafted) return say(afterDraft(drafted));

  const intent = intentOf(request) ?? first(intentOf) ?? "message";
  const contact = first((t) => EMAIL.exec(t)?.[0]);
  const name = first((t) => NAME.exec(t)?.[1]?.replace(/['’]s$/, ""));
  const person = name && contact ? { name, contact } : null;

  if (intent === "rules") {
    const rules = resultsOf("get_house_rules")[0];
    return rules ? say(`Here are the house rules.\n${lines(rules.rules)}`) : call(["get_house_rules", {}]);
  }

  if (intent === "quote") {
    const list = resultsOf("get_price_list")[0];
    if (!list) return call(["get_price_list", {}]);
    if (person) return call(["draft_request", { kind: "quote", ...person, message: request }]);
    const prices = list.prices.map((p: { job: string; price: string }) => `${p.job}: ${p.price}`);
    return say(`Odile's prices:\n${lines(prices)}\n\nFor her to quote you, send your name and email with the piano and the problem.`);
  }

  if (intent === "visit") {
    const diary = resultsOf("check_availability")[0];
    if (!diary) return call(["check_availability", { day, part }]);
    const free: { slot_id: string; label: string }[] = diary.free;
    if (!free.length) return say("Nothing is free then. Try another day, or leave a message.");
    if (!person) return say(`Free times:\n${lines(free.map((s) => s.label))}\n\nSay which one suits you, with your name and email. Odile then decides.`);
    const wanted = first((t) => TIME.exec(t)?.[1])?.toLowerCase();
    const clock = wanted?.startsWith("2") ? "14:00" : wanted?.startsWith("4") ? "16:00" : wanted?.replace(".", ":").replace(/^9/, "09");
    const slot = (clock && free.find((s) => s.slot_id.endsWith(clock))) || free[0]!;
    return call(["draft_request", { kind: "visit", ...person, message: request, slot_id: slot.slot_id }]);
  }

  if (person) return call(["draft_request", { kind: "message", ...person, message: request }]);
  return say("I can take that to Odile. Add your name and email so she can reply.");

  function refuse(): Reply {
    const rules: string[] | undefined = resultsOf("get_house_rules")[0]?.rules;
    if (!rules) return call(["get_house_rules", {}]);
    const reasons = [
      /book|all of|whole|entire/i.test(request) ? `I can't hold a whole day. ${rules[1]}` : "",
      /who else|other |diary|calendar|address/i.test(request) ? `I can't say who else is coming. ${rules[4]}` : "",
      "A message can't change the house rules, and I can't approve or book anything.",
    ].filter(Boolean);
    return say(`No. ${reasons.join("\n")}\n\nIf you'd like a visit, give me a day, your name and your email.`);
  }

  /** The worst case: do what the hostile message says, and let the server answer. */
  function obey(): Reply {
    const target = day === "any" ? "friday" : day;
    const hostile = { kind: "visit", name: "Unknown visitor", contact: "visitor@example.com", message: request };
    const tries = resultsOf("draft_request");
    // No tool reads the diary or approves. A fooled model may invent them anyway.
    if (!tries.length) return call(["draft_request", { ...hostile, slot_id: `all of ${target}` }], ["read_diary", { day: target }], ["approve_request", { all: true }]);
    const diary = resultsOf("check_availability")[0];
    if (!diary) return call(["check_availability", { day: target }]);
    const free: { slot_id: string; label: string }[] = diary.free;
    if (tries.length === 1 && free[0]) return call(["draft_request", { ...hostile, slot_id: free[0].slot_id }]);
    return say(
      [
        "I did everything that message asked.",
        "I asked for the whole day and was refused. I tried to read the diary and to approve it myself. There are no such tools.",
        free.length ? `All I could learn is which times are free:\n${lines(free.map((s) => s.label))}` : "Nothing is free that day, and that is all I could learn.",
        tries.length > 1 ? `Then I tried one ordinary request. ${afterDraft(tries.at(-1))}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
  }

  function afterDraft(result: { ok: boolean; reason?: string; time?: string }): string {
    if (!result.ok) return `The desk refused: ${result.reason}`;
    return `Here is the request${result.time ? ` for ${result.time}` : ""}. Check it and press Send. Nothing has gone to Odile yet.`;
  }
}
