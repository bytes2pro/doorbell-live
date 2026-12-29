import { useConvexAuth, useQuery } from "convex/react";
import { useState } from "react";
import type { ComponentProps } from "react";
import { api } from "../convex/_generated/api";
import { Behind } from "./Behind";
import { Doorstep } from "./Doorstep";
import { Entrance } from "./Entrance";
import { useVisit } from "./visit";
import { Workshop } from "./Workshop";

/** The front page's own desk, for visitors who have not opened a workshop. */
const FRONT_PAGE = "ferrand";

export function App() {
  const door = /^\/d\/([\w-]{1,40})\/?$/.exec(location.pathname)?.[1];
  return (
    <>
      <a className="skip" href="#doorstep">Skip to the doorbell</a>
      <header className="top">
        <a className="wordmark" href="/">
          <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13" /><circle cx="16" cy="16" r="5.5" /></svg>
          Doorbell
        </a>
        <p className="sample">Sample business. <span className="more">Every person, address and price here is made up.</span><span className="short">All names are made up.</span></p>
      </header>
      {door ? <FrontDoor slug={door} /> : <House />}
      <footer>
        <p>Open source, Apache-2.0. Names, emails and words are deleted 21 days after your last ring.</p>
      </footer>
    </>
  );
}

function Intro() {
  return (
    <section className="intro">
      <h1><span>Ring for the piano tuner.</span> <span>Nothing is booked until she says yes.</span></h1>
      <p>Odile Ferrand can't answer the door with her hands inside a piano. <span className="more">Her desk takes the ring from you, or from your AI assistant, and she decides.</span></p>
    </section>
  );
}

/** One door on its own, for a visitor's phone or an assistant's review link. */
function FrontDoor({ slug }: { slug: string }) {
  const front = useQuery(api.door.front, { slug });
  const visit = useVisit(slug);
  if (front === null) {
    return <main className="alone"><h1>There is no door here.</h1><p>Check the address, or <a href="/">go to the front page</a>.</p></main>;
  }
  return (
    <main>
      <Intro />
      <div className="house single"><Doorstep slug={slug} visit={visit} /></div>
    </main>
  );
}

function House() {
  const { isAuthenticated } = useConvexAuth();
  const me = useQuery(api.owner.me, isAuthenticated ? {} : "skip");
  const tray = useQuery(api.owner.tray, me ? {} : "skip");
  const [side, setSide] = useState<"doorstep" | "workshop">("doorstep");
  const slug = me?.slug ?? FRONT_PAGE;
  const waiting = tray?.waiting.length ?? 0;
  return (
    <main>
      <Intro />
      <div className="switch" role="group" aria-label="Which side to show">
        <button type="button" aria-pressed={side === "doorstep"} onClick={() => setSide("doorstep")}>Visitor side</button>
        <button type="button" aria-pressed={side === "workshop"} onClick={() => setSide("workshop")}>
          Owner side {waiting > 0 && <span className="count">{waiting}<span className="unseen"> waiting</span></span>}
        </button>
      </div>
      <Rooms key={slug} slug={slug} side={side} tray={tray} own={Boolean(me)} />
    </main>
  );
}

/** Both sides of one desk. A visitor's key belongs to one door, so this starts fresh per door. */
function Rooms({ slug, side, tray, own }: { slug: string; side: string; tray: ComponentProps<typeof Workshop>["tray"]; own: boolean }) {
  const visit = useVisit(slug);
  return (
    <>
      <div className="house" data-show={side}>
        <Doorstep slug={slug} visit={visit} own={own} />
        <div className="keys" aria-hidden="true" />
        <section className="workshop" aria-labelledby="workshop-title">
          {own ? <Workshop slug={slug} tray={tray} /> : <Entrance slug={slug} />}
        </section>
      </div>
      <Behind slug={slug} visitKey={visit.key} />
    </>
  );
}
