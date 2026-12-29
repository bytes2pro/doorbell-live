/**
 * Server-side reports to Sentry: a gate refused an approval, or the model failed. Only the
 * event's name and a code are sent. Visitors' words, names and emails never leave Convex.
 */
import { createTransport } from "@sentry/core";
import { ServerRuntimeClient } from "@sentry/core/server";
import { v } from "convex/values";
import { env, internalAction } from "./_generated/server";
import { limits } from "./lib/limits";

export const report = internalAction({
  args: { event: v.union(v.literal("approval_refused"), v.literal("model_failed")), code: v.string() },
  returns: v.null(),
  handler: async (ctx, { event, code }) => {
    if (!env.SENTRY_DSN || !(await limits.limit(ctx, "report")).ok) return null;
    const client = new ServerRuntimeClient({
      dsn: env.SENTRY_DSN,
      environment: "convex",
      integrations: [],
      stackParser: () => [],
      transport: (options) =>
        createTransport(options, async ({ body }) => {
          const response = await fetch(options.url, { method: "POST", body: body as string, headers: { "Content-Type": "application/x-sentry-envelope" } });
          return { statusCode: response.status };
        }),
    });
    client.captureEvent({
      message: event,
      level: event === "model_failed" ? "error" : "warning",
      tags: { code: code.slice(0, 40), where: "convex" },
      fingerprint: [event, code],
    });
    await client.flush(3000);
    return null;
  },
});
