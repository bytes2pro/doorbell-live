/** The locked workshop door: open a sample workshop of your own, or sign in again. */
import { useSignInWithUsernamePassword, useSignUpWithUsernamePassword } from "@convex-dev/auth/methods/username-password/react";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import { dateOf, dayTitle, TIMES, workingDays } from "../shared/diary";
import { keepLogin } from "./login";
import { reportFailure } from "./sentry";

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const random = (length: number): string =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => LETTERS[n % LETTERS.length]).join("");

export function Entrance({ slug }: { slug: string }) {
  const { signUp, pending: opening } = useSignUpWithUsernamePassword(api.auth);
  const { signIn, pending: entering } = useSignInWithUsernamePassword(api.auth);
  const [problem, setProblem] = useState("");
  const pending = opening || entering;

  async function open() {
    setProblem("");
    const login = { username: `odile-${random(6)}`, password: `${random(5)}-${random(5)}-${random(5)}` };
    const result = await signUp(login);
    if (result.status === "complete") keepLogin(login);
    else if (result.userError.error === "OTHER_ERROR") {
      reportFailure(result.userError.cause, "open workshop");
      setProblem("The workshop could not be opened just now. Please try again in a few minutes.");
    } else setProblem("That didn't work. Please try once more.");
  }

  async function enter(form: FormData) {
    setProblem("");
    const result = await signIn({ username: String(form.get("username")).trim(), password: String(form.get("password")) });
    if (result.status === "complete") return;
    const { userError } = result;
    if (userError.error === "RATE_LIMITED") setProblem(`Too many tries. Wait ${Math.ceil(userError.retryAfterMs / 1000)} seconds.`);
    else if (userError.error === "OTHER_ERROR") setProblem(reportFailure(userError.cause, "sign in"));
    else setProblem("That username and password don't match.");
  }

  return (
    <div className="entrance">
      <header className="side-head">
        <h2 id="workshop-title">Owner side</h2>
        <p>This side is locked.</p>
      </header>
      <p className="lead">The diary, the names and the tray are only sent to an owner who has signed in.</p>
      <p>Open a sample workshop and you are Odile. It is yours alone, with its own diary and its own front door. No email needed. Until you do, rings on this page go to our own desk.</p>
      <div className="row">
        <button type="button" className="primary" disabled={pending} onClick={() => void open()}>{opening ? "Opening..." : "Open a sample workshop"}</button>
      </div>
      <p className="form-error" role="alert">{problem}</p>
      <details>
        <summary>Sign in to one you opened before</summary>
        <form className="sign-in" onSubmit={(event) => { event.preventDefault(); void enter(new FormData(event.currentTarget)); }}>
          <label htmlFor="username">Username</label>
          <input id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          <div className="row"><button type="submit" disabled={pending}>{entering ? "Signing in..." : "Sign in"}</button></div>
        </form>
      </details>
      <OutsideView slug={slug} />
    </div>
  );
}

/** The diary as an outsider or an AI gets it. */
function OutsideView({ slug }: { slug: string }) {
  const today = dateOf(Date.now());
  const free = useQuery(api.door.freeTimes, { slug, today });
  return (
    <section aria-labelledby="outside-title">
      <h3 id="outside-title">All that shows from outside</h3>
      {workingDays(today, 5).map((date) => (
        <div className="day" key={date}>
          <h4>{dayTitle(date)}</h4>
          <ul>
            {TIMES.map(({ start }) => {
              const open = free?.includes(`${date}T${start}`);
              return <li key={start} className={open ? "free" : "covered"}><time>{start}</time><span>{!free ? "" : open ? "free" : "not free"}</span></li>;
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
