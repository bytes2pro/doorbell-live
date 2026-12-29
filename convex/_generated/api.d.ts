/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agent from "../agent.js";
import type * as auth from "../auth.js";
import type * as cleanup from "../cleanup.js";
import type * as crons from "../crons.js";
import type * as desk from "../desk.js";
import type * as desks from "../desks.js";
import type * as door from "../door.js";
import type * as http from "../http.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_diary from "../lib/diary.js";
import type * as lib_gate from "../lib/gate.js";
import type * as lib_limits from "../lib/limits.js";
import type * as lib_mcp from "../lib/mcp.js";
import type * as lib_model from "../lib/model.js";
import type * as lib_talk from "../lib/talk.js";
import type * as owner from "../owner.js";
import type * as sentry from "../sentry.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agent: typeof agent;
  auth: typeof auth;
  cleanup: typeof cleanup;
  crons: typeof crons;
  desk: typeof desk;
  desks: typeof desks;
  door: typeof door;
  http: typeof http;
  "lib/access": typeof lib_access;
  "lib/diary": typeof lib_diary;
  "lib/gate": typeof lib_gate;
  "lib/limits": typeof lib_limits;
  "lib/mcp": typeof lib_mcp;
  "lib/model": typeof lib_model;
  "lib/talk": typeof lib_talk;
  owner: typeof owner;
  sentry: typeof sentry;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
