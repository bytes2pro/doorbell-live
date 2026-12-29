/** The desk's AI. It answers one ring, with four tools and no way to book, approve or read names. */
import { v } from "convex/values";
import { dateOf } from "../shared/diary";
import { scriptedReply, STAND_IN } from "../shared/stand-in";
import { houseRules, INSTRUCTIONS, priceList, TOOLS } from "../shared/tools";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { callModel, modelName, requestBody } from "./lib/model";
import type { ChatMessage, ToolCall } from "./lib/model";

const MAX_STEPS = 6;
const str = (value: unknown): string => (typeof value === "string" ? value.slice(0, 2000) : "");

interface Ring {
  conversationId: Id<"conversations">;
  turn: number;
  deskId: Id<"desks">;
}

interface Answer {
  text: string;
  note: string;
  unknownTools: string[];
  calls: { model: string; body: string }[];
}

async function runTool(ctx: ActionCtx, ring: Ring, call: ToolCall): Promise<unknown> {
  switch (call.name) {
    case "get_house_rules":
      return houseRules();
    case "get_price_list":
      return priceList();
    case "check_availability":
      return await ctx.runQuery(internal.desk.freeTimes, {
        deskId: ring.deskId,
        today: dateOf(Date.now()),
        day: str(call.args.day) || undefined,
        part: str(call.args.part) || undefined,
      });
    case "draft_request":
      return await ctx.runMutation(internal.desk.draft, {
        conversationId: ring.conversationId,
        turn: ring.turn,
        input: {
          kind: str(call.args.kind),
          name: str(call.args.name),
          contact: str(call.args.contact),
          message: str(call.args.message),
          slot_id: str(call.args.slot_id) || undefined,
        },
      });
    default:
      return null;
  }
}

async function think(ctx: ActionCtx, ring: Ring, start: ChatMessage[], model: string | null, fooled: boolean): Promise<Answer> {
  const messages = [...start];
  const used = new Set<string>();
  const answer: Answer = { text: "", note: "", unknownTools: [], calls: [] };
  const name = model ?? (fooled ? `${STAND_IN}, playing fooled` : STAND_IN);
  for (let step = 0; step < MAX_STEPS; step++) {
    const body = requestBody(name, messages, TOOLS);
    answer.calls.push({ model: name, body: JSON.stringify(body, null, 2).slice(0, 20_000) });
    const reply = model ? await callModel(env, body) : scriptedReply(messages, fooled);
    if (!reply.toolCalls.length) {
      answer.text = reply.content.trim().slice(0, 2000);
      break;
    }
    messages.push({ role: "assistant", content: reply.content, toolCalls: reply.toolCalls });
    for (const call of reply.toolCalls) {
      const result = await runTool(ctx, ring, call);
      if (result === null) answer.unknownTools.push(call.name.replace(/[^\w-]/g, "").slice(0, 40) || "that");
      else used.add(call.name);
      messages.push({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify(result ?? { ok: false, reason: `There is no tool called ${call.name.slice(0, 40)}.` }),
      });
    }
  }
  answer.text ||= "I couldn't finish that. Please try saying it another way.";
  answer.note = `${used.size ? `Tools: ${[...used].join(", ")}. ` : ""}Answered by: ${name}.`;
  return answer;
}

export const answer = internalAction({
  args: { conversationId: v.id("conversations"), turn: v.number(), fooled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { conversationId, turn, fooled }) => {
    const history = await ctx.runQuery(internal.desk.history, { conversationId, turn });
    if (!history) return null;
    const ring: Ring = { conversationId, turn, deskId: history.deskId };
    const start: ChatMessage[] = [
      { role: "system", content: INSTRUCTIONS },
      ...history.messages
        .filter((m) => m.kind !== "error")
        .map((m): ChatMessage => (m.kind === "visitor" ? { role: "user", content: m.text } : { role: "assistant", content: m.text })),
    ];

    let result: Answer | null = null;
    // The fooled model is always the script: it exists to show what still holds.
    const model = fooled ? null : modelName(env);
    if (model && (await ctx.runMutation(internal.desk.takeModelTurn, { deskId: ring.deskId }))) {
      try {
        result = await think(ctx, ring, start, model, false);
      } catch (error) {
        console.error("The model failed.", error);
        await ctx.scheduler.runAfter(0, internal.sentry.report, { event: "model_failed", code: error instanceof Error ? error.name : "unknown" });
      }
    }
    const standingIn = model !== null && result === null;
    try {
      result ??= await think(ctx, ring, start, null, fooled);
      const note = standingIn ? `${result.note} The AI model was not available.` : result.note;
      await ctx.runMutation(internal.desk.finish, { conversationId, turn, kind: "desk", ...result, note });
    } catch (error) {
      console.error("The desk failed.", error);
      await ctx.runMutation(internal.desk.finish, {
        conversationId,
        turn,
        kind: "error",
        text: "The desk could not answer. Nothing was sent. Please ring again.",
        unknownTools: [],
        calls: [],
      });
    }
    return null;
  },
});
