/** What a careful visitor would want to check. */
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../convex/_generated/api";

const SITE = import.meta.env.VITE_CONVEX_SITE_URL as string;

export function Behind({ slug, visitKey }: { slug: string; visitKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="behind" aria-labelledby="behind-title">
      <h2 id="behind-title">Behind the door</h2>
      <details>
        <summary>How nothing gets booked by itself</summary>
        <ol>
          <li>The AI has no tool that books, approves or reads the diary. The most it can do is write a draft.</li>
          <li>You see the exact request and press Send. Only that content, by its SHA-256 fingerprint, reaches the tray.</li>
          <li>The owner, signed in, presses Approve on what she read. If it changed, the approval is refused.</li>
          <li>The approval is checked, used up and booked in one database step. It works once, and a request expires after two days.</li>
          <li>Two people can ask for the same time. Only one can ever be booked.</li>
        </ol>
      </details>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>Exactly what the model was sent</summary>
        <p>The full body of each model request from your last rings, newest first. Search it for a client's name from the diary. You won't find one.</p>
        {open && <SentToModel visitKey={visitKey} />}
      </details>
      <details>
        <summary>Ring it from your own AI assistant</summary>
        <p>Add this address to any assistant that takes MCP servers. No key or account is needed.</p>
        <p><code>{SITE}/mcp/{slug}</code></p>
        <p>Then ask it: "Ask the piano workshop for a tuning on Thursday morning." It reads the free times, writes a draft and gives you a link. You check the draft there and press Send.</p>
      </details>
    </section>
  );
}

function SentToModel({ visitKey }: { visitKey: string }) {
  const calls = useQuery(api.door.sentToModel, { key: visitKey });
  return <pre tabIndex={0}>{calls?.length ? calls.map((call) => `To ${call.model}\n${call.body}`).join("\n\n") : "Nothing yet."}</pre>;
}
