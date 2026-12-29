# Doorbell Live

A front desk for a one-person business that people **and their AI assistants** can ring.
A visitor asks for a visit, a quote or leaves a message. An AI checks the free times and
drafts the request. The owner sees it arrive on her own screen. **Nothing is booked until
she says yes.**

**Live:** https://doorbell-live.vercel.app

The sample business is Ferrand Piano Workshop. Every person, address and price is made up.

![Two people want the same time](screenshots/3-two-people-want-one-time.png)

## Try it in a minute

1. Press **Open a sample workshop**. You are now Odile, the owner, with a diary of your own.
2. Open your front door on a phone. The address is at the top of the owner side.
3. On the phone, press **Book a tuning**, read the request and press **Send it**. It lands on
   the owner's screen without a reload.
4. Ring again from the computer for the same time. Approve both. Only one can be booked.
5. Press **Try to break the rules**. Then tick **Play a fooled model** and press it again. The
   model now obeys the attacker and still gets no names, no whole day and no booking.

## Why

A one-person business can't answer the door while working. More and more, the caller will be
somebody's assistant. An owner won't give an AI the power to book, and should not have to.
Doorbell lets anyone ring and keeps the decision with a person.

## How a ring becomes a booking

```mermaid
flowchart LR
  V[Visitor's browser] -->|ring| C
  A[Visitor's AI assistant] -->|MCP| C
  subgraph convex [Convex]
    C[Conversation] --> D[The desk's AI]
    D -->|free times only| F[(diary)]
    D -->|draft| G1{{Visitor's gate}}
    G1 --> T[Owner's tray]
    T --> G2{{Owner's gate}}
    G2 -->|one transaction| F
  end
  G1 -.->|the visitor presses Send| V
  T -.->|live| O[Owner's screen, signed in]
  O -->|presses Approve| G2
```

| Part | File |
| --- | --- |
| What a visitor can call, with no account | [convex/door.ts](convex/door.ts) |
| What the owner can call, signed in | [convex/owner.ts](convex/owner.ts) |
| The two gates, stored as rows | [convex/lib/gate.ts](convex/lib/gate.ts), [packages/gate](packages/gate) |
| The desk's AI and its four tools | [convex/agent.ts](convex/agent.ts), [shared/tools.ts](shared/tools.ts) |
| The house rules, held in code | [shared/rules.ts](shared/rules.ts) |
| The door for AI assistants | [convex/http.ts](convex/http.ts), [convex/lib/mcp.ts](convex/lib/mcp.ts) |
| Tables | [convex/schema.ts](convex/schema.ts) |

## What holds, whatever the model does

- **No tool books, approves or reads the diary.** The AI can read the rules, the prices and
  the free times, and write a draft.
- **An approval covers one exact request.** The owner's press carries the SHA-256 fingerprint
  of what she read. If one letter changed, it is refused.
- **It works once.** `owner.approve` checks the approval, uses it up and takes the time in a
  single Convex mutation. Convex runs it again if another booking lands first, so two
  approvals can't take one time.
- **It expires.** A draft waits an hour, a request waits two days. The gate checks the clock
  itself and does not rely on the timer.
- **The owner is whoever is signed in.** Owner functions never take a desk or a user as an
  argument. Another owner's request looks like no request at all.
- **Visitors see free times, never names.** They are also never told that somebody else has
  rung, even with the same email. Only the owner sees that.
- **A visitor's key is 32 random bytes in their browser.** The database keeps only its hash.

## Ring it from your own assistant

Each workshop is also a small [MCP](https://modelcontextprotocol.io) server, with no key and
no account:

```text
https://adamant-mongoose-892.convex.site/mcp/ferrand
```

The assistant gets five tools: house rules, prices, free times, draft a request, and check a
request. A draft comes back as a link. The visitor opens it, reads the exact request and
presses Send. It speaks the 2026-07-28 revision and still answers older clients.

## What is real and what is a stand-in

| | |
| --- | --- |
| Diary, tray, approvals, sign-in, live updates, rate limits, MCP server | Real |
| The AI on the live site | A **scripted stand-in**, because no model key is set. Every answer says so. It matches a few kinds of request with patterns |
| A real model | Built and tested against a fake model service. Set a key and it answers instead. If it fails, the stand-in takes over and says so |
| The fooled model | Always a script. It plays the worst case on purpose |
| The business and its clients | Made up. No email is sent |

To use a real model, set these in Convex. Any service with an OpenAI-style
`/chat/completions` works. The default is OpenRouter with `anthropic/claude-haiku-5.5`.

```shell
npx convex env set --prod AI_API_KEY ...
npx convex env set --prod AI_BASE_URL ...   # optional
npx convex env set --prod AI_MODEL ...      # optional
```

The server uses a real model for about 60 rings a day per desk and about 400 a day in all.
After that the stand-in answers.

## Convex and Sentry

**Convex** holds all of it: tables and indexes, live queries, mutations, actions, HTTP
actions, scheduled functions and crons, plus the Convex Auth and Rate Limiter components.

**Sentry** watches two things. The page reports crashes and failed presses
([src/sentry.ts](src/sentry.ts)). The server reports when the owner's gate refuses an approval, or the
model fails ([convex/sentry.ts](convex/sentry.ts)). Reports carry a name and a code. Visitors'
words, names, emails and keys are left out.

## Run it

```shell
pnpm install
npx convex dev      # makes your own Convex project and writes .env.local
pnpm dev
```

## Tests

```shell
pnpm typecheck
pnpm test           # 33 backend tests, 15 gate tests
pnpm e2e https://doorbell-live.vercel.app
```

The backend tests cover booking, double booking, expiry, access rules, the list of public
functions, rate limits, hostile rings, a hostile real model and the MCP server. The live run
makes 33 checks in a real browser. One sends four approvals at the same moment and expects one
booking. Four are accessibility checks.

## Limits

- Convex functions don't see a caller's address, so rate limits are per visitor, per desk and
  overall. A determined flood could use up a desk's allowance for an hour.
- A browser tool that drives the mouse counts as a person.
- Free times show when the owner is busy. That is what a free list is.
- Sample workshops are not deleted. Rings are: names, emails and words go 21 days after the
  visitor's last ring.
- There is no password reset. A sample workshop's sign-in is shown once.
- Times are the workshop's own. English only. The house rules are fixed in code.

## Where it comes from

Made for Convex Build Break, first commit 30 December 2026 (India time). The gate library, the
look and the sample business come from [Doorbell](https://github.com/bytes2pro/doorbell), our
static version from the same week, which has no server. The backend and the page are new.

Apache-2.0. Copyright 2026 Bytes2Pro. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
