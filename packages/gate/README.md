# approval-gate

A tiny approval gate for agentic web pages. An agent may draft. Only a person releases.

No dependencies, one file, Apache-2.0. It runs in a browser, or in Node 20 or newer.

## The rules it holds

| Rule | What happens otherwise |
| --- | --- |
| A proposal gets an id and a SHA-256 hash of its exact content | Content that JSON would silently change (`undefined`, `NaN`, class instances) is refused |
| Approval needs proof of a person | By default: a trusted `click` or `submit`, while its handler runs, used once |
| Approval names the hash the person saw | If the content changed, `changed` |
| Release must offer the same content | Anything else is `changed` |
| One approval, one release | A second release is `used`, also when two run at once |
| Approvals expire (5 minutes), proposals expire (72 hours) | `expired` |
| Editing voids the approval | `not_approved` until approved again |
| Approvals do not survive a reload | `restore` turns `approved` back into `pending` |

## Use it

```js
import { createGate } from "approval-gate";

const gate = createGate();

// Hand code that drafts only this view. It cannot approve or release.
const drafts = gate.proposer();
const proposal = await drafts.propose("send_email", { to: "sam@example.com", subject: "Hello" });

// Show proposal.content and proposal.hash, then approve from the button's own handler.
button.addEventListener("click", async (event) => {
  await gate.approve(proposal.id, proposal.hash, event); // call it before any await
  const receipt = await gate.release(proposal.id, proposal.content);
  await send(receipt.content); // carry out exactly what was approved
});
```

In a browser with no bundler, copy `dist/index.js` next to your page and import it by path.

## API

`createGate(options)` returns `propose`, `get`, `list`, `revise`, `approve`, `decline`,
`release`, `events`, `proposer`, `snapshot` and `restore`. Failures throw `GateError` with a
`code`: `not_found`, `not_human`, `changed`, `not_approved`, `expired`, `used`, `declined`
or `invalid`.

Options: `proposalTtlMs`, `approvalTtlMs`, `verifyHuman(evidence)`, `now`, `randomId`,
`onChange(event)`. `canonicalJson`, `fingerprint`, `shortHash` and `isTrustedGesture` are
exported too.

## What it does not do

- It stops a model, its tools and untrusted text from releasing anything. It does not stop
  hostile JavaScript on your own origin, which can do whatever your page can do.
- A browser automation tool that drives the mouse makes trusted events. The default check
  counts it as a person.
- For money, or anything that matters, run the gate on your server and pass a
  `verifyHuman` that checks a signed-in session.

## Build and test

```shell
pnpm build   # writes dist/
pnpm test
```
