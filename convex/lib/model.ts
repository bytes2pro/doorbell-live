/** One call to a real AI model, through any OpenAI-style chat completions service. */
import type { ToolSpec } from "../../shared/tools";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  name?: string;
}

export interface Reply {
  content: string;
  toolCalls: ToolCall[];
}

interface ModelEnv {
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
}

const DEFAULT_URL = "https://openrouter.ai/api/v1";
const DEFAULT_MODEL = "anthropic/claude-haiku-5.5";

/** The model's name, or null when no key is set and the scripted stand-in answers. */
export const modelName = (env: ModelEnv): string | null => (env.AI_API_KEY ? env.AI_MODEL || DEFAULT_MODEL : null);

/** The exact body sent. Visitors can read it on the page. */
export function requestBody(model: string, messages: ChatMessage[], tools: ToolSpec[]): Record<string, unknown> {
  return {
    model,
    max_tokens: 600,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.toolCalls?.length
        ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
        : {}),
      ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
    })),
    tools: tools.map((tool) => ({ type: "function", function: tool })),
  };
}

function parseArgs(text: unknown): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(String(text || "{}"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function callModel(env: ModelEnv, body: Record<string, unknown>): Promise<Reply> {
  const response = await fetch(`${(env.AI_BASE_URL || DEFAULT_URL).replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.AI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`The model service answered ${response.status}.`);
  const data = (await response.json()) as {
    choices?: { message?: { content?: unknown; tool_calls?: { id?: unknown; function?: { name?: unknown; arguments?: unknown } }[] } }[];
  };
  const message = data.choices?.[0]?.message;
  if (!message) throw new Error("The model service sent no answer.");
  return {
    content: typeof message.content === "string" ? message.content : "",
    toolCalls: (message.tool_calls ?? []).slice(0, 4).map((call, index) => ({
      id: String(call.id ?? `call_${index}`),
      name: String(call.function?.name ?? ""),
      args: parseArgs(call.function?.arguments),
    })),
  };
}
