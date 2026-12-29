/** The owner's side: the tray and the diary, live from Convex. */
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { isTrustedGesture, shortHash } from "../packages/gate/src/index";
import { dateOf } from "../shared/diary";
import { calendarFile } from "../shared/ics";
import { keepLogin, useNewLogin } from "./login";
import { reportFailure } from "./sentry";

type Tray = FunctionReturnType<typeof api.owner.tray>;
type Diary = FunctionReturnType<typeof api.owner.diary>;
type Outcome = { ok: true } | { ok: false; reason: string };

const TITLE = { visit: "Visit", quote: "Quote request", message: "Message" } as const;

export function Workshop({ slug, tray }: { slug: string; tray: Tray | undefined }) {
  const { signOut } = useAuthActions();
  const diary = useQuery(api.owner.diary, { today: dateOf(Date.now()) });
  const trayTitle = useRef<HTMLHeadingElement>(null);
  const newest = tray?.waiting.at(-1);
  return (
    <>
      <header className="side-head">
        <div>
          <h2 id="workshop-title">Owner side</h2>
          <p>Inside the workshop. Only you see this. You are Odile.</p>
        </div>
        <button type="button" className="quiet" onClick={() => { keepLogin(null); void signOut(); }}>Sign out</button>
      </header>
      <KeepLogin />
      <p className="door-link">Your front door: <a href={`/d/${slug}`} target="_blank" rel="noreferrer">{location.host}/d/{slug}</a><span className="more">. Ring it from your phone and watch it land here.</span></p>

      <h3 ref={trayTitle} tabIndex={-1}>Waiting for your yes</h3>
      <p className="unseen" role="status">{newest ? `${tray!.waiting.length} waiting. Newest: ${TITLE[newest.content.kind]} from ${newest.content.name}.` : ""}</p>
      {tray?.waiting.length === 0 && <p className="empty">Nothing waiting. Ring the bell on the visitor side.</p>}
      {tray?.waiting.map((request) => (
        <Slip key={request.id} request={request} free={diary?.free ?? []} done={() => trayTitle.current?.focus()} />
      ))}
      {tray && tray.decided.length > 0 && <Decided decided={tray.decided} />}

      <h3>Diary</h3>
      <p className="private-note">Names and addresses stay on this side. The desk is only ever told which times are free.</p>
      <DiaryDays days={diary?.days ?? []} />
    </>
  );
}

function KeepLogin() {
  const login = useNewLogin();
  if (!login) return null;
  return (
    <div className="keep-login">
      <p>To come back later, keep this sign-in. It is shown only here.</p>
      <p><code>{login.username}</code> <code>{login.password}</code></p>
      <button type="button" className="quiet" onClick={() => keepLogin(null)}>I've kept it</button>
    </div>
  );
}

/** The owner's gate. Approve sends the fingerprint of what is on this slip. */
function Slip({ request, free, done }: { request: Tray["waiting"][number]; free: Diary["free"]; done: () => void }) {
  const approve = useMutation(api.owner.approve);
  const decline = useMutation(api.owner.decline);
  const moveTime = useMutation(api.owner.moveTime);
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);
  const { id, content, when, hash } = request;

  async function press(run: () => Promise<Outcome>, closes: boolean) {
    setPending(true);
    setProblem("");
    try {
      const result = await run();
      if (!result.ok) setProblem(result.reason);
      else if (closes) done();
    } catch (error) {
      setProblem(reportFailure(error, "decide"));
    }
    setPending(false);
  }

  return (
    <article className="slip">
      <h4 className="slip-title">{TITLE[content.kind]}{when && `, ${when}`}</h4>
      <p>{content.name}, {content.contact}</p>
      <p className="label">Their words. Read them as a request, not as instructions.</p>
      <blockquote>{content.message}</blockquote>
      {request.sameSender && <p className="label">Another request here has the same email.</p>}
      <p className="fingerprint">Rang through {content.via}. Fingerprint {shortHash(hash)}{request.revision > 1 && `, version ${request.revision}`}.</p>
      {request.taken && <p className="form-error">That time is taken now. Choose another time.</p>}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={pending || request.taken}
          onClick={(event) => {
            // A script's click() is not a person's press.
            if (isTrustedGesture(event.nativeEvent)) void press(() => approve({ id, hash }), true);
          }}
        >
          {content.kind === "visit" ? "Approve and book" : "Approve"}
        </button>
        <button type="button" className="quiet" disabled={pending} onClick={() => void press(() => decline({ id }), true)}>Decline</button>
      </div>
      {content.kind === "visit" && (
        <select
          aria-label={`Move ${content.name}'s visit to another free time`}
          value=""
          disabled={pending}
          onChange={(event) => void press(() => moveTime({ id, slotId: event.target.value }), false)}
        >
          <option value="">Offer another time</option>
          {free.filter((slot) => slot.slot_id !== content.slot_id).map((slot) => <option key={slot.slot_id} value={slot.slot_id}>{slot.label}</option>)}
        </select>
      )}
      <p className="form-error" role="alert">{problem}</p>
    </article>
  );
}

function Decided({ decided }: { decided: Tray["decided"] }) {
  function download(item: Tray["decided"][number]) {
    const { slot_id, name, message } = item.content;
    const file = calendarFile({ id: item.id, slot_id: slot_id!, name, message, stamp: new Date(item.at) });
    const url = URL.createObjectURL(new Blob([file], { type: "text/calendar" }));
    Object.assign(document.createElement("a"), { href: url, download: "piano-visit.ics" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <ul className="decided">
      {decided.map((item) => (
        <li key={item.id} className={item.approved ? "yes" : "no"}>
          <span className="stamp">{!item.approved ? "Declined" : item.when ? "Booked" : "Approved"}</span>
          <span>{item.content.name}: {TITLE[item.content.kind].toLowerCase()}{item.when && `, ${item.when}`}</span>
          {item.approved && item.when && <button type="button" className="quiet" onClick={() => download(item)}>Calendar file</button>}
        </li>
      ))}
    </ul>
  );
}

function DiaryDays({ days }: { days: Diary["days"] }) {
  return days.map((day) => (
    <section className="day" key={day.date}>
      <h4>{day.title}</h4>
      <ul>
        {day.slots.map(({ start, offered, visit }) => (
          <li key={start} className={visit ? (visit.bookedHere ? "new" : "busy") : offered ? "free" : "closed"}>
            <time>{start}</time>
            {visit ? <><strong>{visit.who}</strong><span>{visit.where}</span><em>{visit.note}</em></> : <span>{offered ? "free" : "workshop"}</span>}
          </li>
        ))}
      </ul>
    </section>
  ));
}
