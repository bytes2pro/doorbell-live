# Hackathon log

- **Project:** Doorbell Live
- **Event:** Build Break
- **What it does:** A front desk for a one-person business that people and their AI assistants can ring, where nothing is booked until the signed-in owner approves the exact request.
- **Live app:** https://doorbell-live.vercel.app
- **Repo:** https://github.com/bytes2pro/doorbell-live
- **Frontend:** Vercel
- **Convex deployment:** https://adamant-mongoose-892.convex.cloud
- **Components:** @convex-dev/auth, @convex-dev/rate-limiter
- **Partner stack:** convex, sentry
- **Convex features:** schema, indexes, queries, mutations, actions, HTTP actions, scheduled functions, crons, realtime queries
- **Auth:** Convex Auth
- **AI models:** anthropic/claude-haiku-5.5 is the default when a key is set; no key is set on the live site yet, so a labelled scripted stand-in answers
- **Started:** 2026-12-29T20:14:56Z
- **Last updated:** 2026-12-29T20:14:56Z

## Partner evidence

- **Convex:** diary, tray, approvals, sign-in, live updates, rate limits and the MCP server for assistants (`convex/schema.ts`, `convex/owner.ts`, `convex/door.ts`, `convex/http.ts`)
- **Sentry:** page errors and failed presses, and server reports when an approval is refused or the model fails (`src/sentry.ts`, `convex/sentry.ts`)

## Log

### 2026-12-29 - da4e255
Started the live version. Brought over the approval gate library, the look and the sample
business from Doorbell, our static site from the same week. Rewrote the house rules, the
diary dates and the AI's tools for a server (`packages/gate`, `shared/rules.ts`,
`shared/tools.ts`).

### 2026-12-29 - df72974
The diary, the tray and the approvals moved into Convex. A visitor rings without an account,
an action answers with four tools, and the owner's approval is checked, used and booked in
one mutation. Added owner sign-in, rate limits, an MCP server for assistants, a daily
clean-up, server reports to Sentry and 33 tests. Convex features: schema, indexes, queries,
mutations, actions, HTTP actions, scheduled functions, crons (`convex/owner.ts`,
`convex/lib/gate.ts`, `convex/agent.ts`, `convex/http.ts`).

### 2026-12-29 - b3d8162
Built the two-sided page on live queries and put it on Vercel, with Sentry for page errors.
Ran the whole flow on the live address: two visitors and one time, four approvals at the same
moment with one booking, a model that obeys an attacker, and an assistant over MCP
(`src/Doorstep.tsx`, `src/Workshop.tsx`, `scripts/e2e.mjs`).
