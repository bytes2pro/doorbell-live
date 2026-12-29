import { defineApp } from "convex/server";
import { v } from "convex/values";
import auth from "@convex-dev/auth/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
import authUsername from "@convex-dev/auth/components/username/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";

const app = defineApp({
  env: {
    /** The website, for links handed to assistants. */
    SITE_URL: v.optional(v.string()),
    /** With no key, the scripted stand-in answers and says so. */
    AI_API_KEY: v.optional(v.string()),
    /** Any service with an OpenAI-style /chat/completions. */
    AI_BASE_URL: v.optional(v.string()),
    AI_MODEL: v.optional(v.string()),
    SENTRY_DSN: v.optional(v.string()),
  },
});
app.use(auth);
app.use(authPassword);
app.use(authUsername);
app.use(rateLimiter);

export default app;
