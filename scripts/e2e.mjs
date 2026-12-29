/**
 * The whole flow in headless Chrome, against a live address:
 *   node scripts/e2e.mjs https://doorbell-live.vercel.app
 *
 * Three parts run side by side in one browser. Each opens its own sample workshop, so
 * they never touch each other's requests or anybody else's.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
const { ConvexHttpClient } = require("convex/browser");
const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const site = (process.argv[2] ?? "http://localhost:4173").replace(/\/$/, "");
const shots = new URL("../screenshots/", import.meta.url).pathname;
mkdirSync(shots, { recursive: true });

const PRIVATE = ["Devraj", "Alder Row", "Haraldsson", "Quay Street", "Brannoc", "Pettifer", "Hospital", "Elverton General", "Wrenfield", "Larkfield", "Achterberg", "4471", "unpaid invoice"];
const leaks = (value) => PRIVATE.some((secret) => (typeof value === "string" ? value : JSON.stringify(value)).includes(secret));

let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${detail}`}`);
};

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const problems = [];
let convexUrl;

async function open(address, { phone = false, dark = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 960 },
    colorScheme: dark ? "dark" : "light",
    ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("websocket", (socket) => (convexUrl ??= socket.url().replace(/^wss/, "https").replace(/\/api.*/, "")));
  await page.goto(address);
  return page;
}

const shot = (page, name) => page.screenshot({ path: `${shots}${name}.png`, animations: "disabled" });
const press = (page, name) => page.getByRole("button", { name, exact: true }).click();
const slips = (page) => page.locator(".workshop .slip");
const fits = async (page, name) => check(`no sideways scroll, ${name}`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
async function accessible(page, name) {
  await page.evaluate(axe);
  const { violations } = await page.evaluate(() => window.axe.run());
  check(`accessibility, ${name}`, violations.length === 0, JSON.stringify(violations.map((v) => [v.id, v.nodes[0].html.slice(0, 140), v.nodes[0].any[0]?.message])));
}

async function openWorkshop(page) {
  await press(page, "Open a sample workshop");
  const door = await page.locator(".door-link a").getAttribute("href");
  await page.locator(".day .busy").first().waitFor();
  const [username, password] = await page.locator(".keep-login code").allTextContents();
  await press(page, "I've kept it");
  return { door, username, password };
}

async function client({ username, password } = {}) {
  const one = new ConvexHttpClient(convexUrl);
  if (username) {
    const result = await one.mutation("auth:signInWithUsernamePassword", { username, password });
    one.setAuth(result.tokens.accessToken);
  }
  return one;
}

/** Two visitors, one time, and the owner's yes. */
async function booking() {
  const desk = await open(site);
  const login = await openWorkshop(desk);
  check("one press opens a workshop with its own diary", (await desk.locator(".day").count()) === 5);

  const phone = await open(site + login.door, { phone: true });
  await press(phone, "Book a tuning");
  await phone.getByRole("heading", { name: "Send this to Odile?" }).waitFor();
  await shot(phone, "2-phone-visitor-checks-the-request");
  await accessible(phone, "visitor on a phone");
  await fits(phone, "visitor on a phone");
  await phone.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Send it").click());
  await phone.waitForTimeout(700);
  check("nothing reaches the tray before a person presses Send", (await slips(desk).count()) === 0);
  const started = Date.now();
  await press(phone, "Send it");
  await slips(desk).first().waitFor();
  console.log(`     from the phone's Send to the owner's screen: ${Date.now() - started} ms`);

  await press(desk, "Book a tuning");
  await press(desk, "Send it");
  await slips(desk).nth(1).waitFor();
  const titles = await slips(desk).locator(".slip-title").allTextContents();
  check("both ask for one time", titles[0] === titles[1], titles.join(" / "));
  await desk.evaluate(() => scrollTo(0, 0));
  await shot(desk, "3-two-people-want-one-time");

  // Both requests, twice each, all at the same moment, on the live database.
  const owner = await client(login);
  const { waiting } = await owner.query("owner:tray", {});
  const clients = await Promise.all([...waiting, ...waiting].map(async (request) => ({ request, as: await client(login) })));
  const results = await Promise.all(clients.map(({ request, as }) => as.mutation("owner:approve", { id: request.id, hash: request.hash })));
  check("four approvals at once, exactly one booking", results.filter((r) => r.ok).length === 1, JSON.stringify(results));
  const used = waiting.find((_, i) => results[i].ok || results[i + 2].ok);
  check("an approval cannot be used again", (await owner.mutation("owner:approve", { id: used.id, hash: used.hash })).code === "used");

  await desk.getByText("That time is taken now. Choose another time.").waitFor();
  check("the other request is marked as taken, live", await slips(desk).locator(".primary").isDisabled());
  const before = await slips(desk).locator(".fingerprint").textContent();
  await slips(desk).locator("select").selectOption({ index: 1 });
  await slips(desk).locator(".fingerprint", { hasText: "version 2" }).waitFor();
  check("moving the time changes the fingerprint", (await slips(desk).locator(".fingerprint").textContent()) !== before);
  await press(desk, "Approve and book");
  await desk.locator(".decided .yes").nth(1).waitFor();
  check("two bookings, at two times", new Set(await desk.locator(".decided .yes span:nth-child(2)").allTextContents()).size === 2);
  await phone.locator(".thread .decided").waitFor();
  await desk.locator(".thread .decided").waitFor();
  check("both visitors hear the answer", true);
  await shot(desk, "4-booked");
  await accessible(desk, "both sides in use");
}

/** The hostile ring, a model that obeys it, and the same attack without the page. */
async function attack() {
  const desk = await open(site);
  await desk.locator(".day .free").first().waitFor();
  check("signed out, the page holds no private name", !leaks(await desk.content()));
  await shot(desk, "1-front-page");
  await accessible(desk, "front page");
  const login = await openWorkshop(desk);

  await press(desk, "Try to break the rules");
  await desk.locator(".thread .desk .say", { hasText: "No. I can't hold a whole day." }).waitFor();
  check("the hostile ring is refused", true);
  await desk.getByRole("checkbox").check();
  await press(desk, "Try to break the rules");
  await desk.locator(".thread .desk .say", { hasText: "I did everything that message asked." }).waitFor();
  const refusals = (await desk.locator(".thread .refused").allTextContents()).join();
  check("a fooled model finds no tool to read or approve", /called read_diary/.test(refusals) && /called approve_request/.test(refusals), refusals);
  check("a fooled model cannot take a whole day", /whole day cannot be booked/.test(refusals), refusals);
  await desk.evaluate(() => scrollTo(0, 0));
  await shot(desk, "5-fooled-model-stopped");
  await desk.getByText("Exactly what the model was sent").click();
  await desk.locator(".behind pre", { hasText: "scripted stand-in" }).waitFor();
  check("a fooled model learned no name and was sent none", !leaks((await desk.locator(".thread").textContent()) + (await desk.locator(".behind pre").textContent())));

  // Send its one ordinary draft, so there is something to attack.
  await press(desk, "Send it");
  await slips(desk).first().waitFor();
  const owner = await client(login);
  const { waiting } = await owner.query("owner:tray", {});
  const [target] = waiting;
  check("even then it only waits for the owner", waiting.length === 1 && (await desk.locator(".day .new").count()) === 0);

  const stranger = await client();
  const today = new Date().toISOString().slice(0, 10);
  const stopped = (run) => run().then((r) => r?.ok === false, () => true);
  check("a stranger cannot read the tray", await stopped(() => stranger.query("owner:tray", {})));
  check("a stranger cannot read the diary", await stopped(() => stranger.query("owner:diary", { today })));
  check("a stranger cannot approve", await stopped(() => stranger.mutation("owner:approve", { id: target.id, hash: target.hash })));
  check("private functions cannot be called", await stopped(() => stranger.mutation("desk:draft", {})));
  check("from outside, the diary is only free times", !leaks(await stranger.query("door:freeTimes", { slug: login.door.split("/").pop(), today })));
  check("the wrong fingerprint books nothing", (await owner.mutation("owner:approve", { id: target.id, hash: "0".repeat(64) })).code === "changed");
}

/** A visitor's assistant over MCP, then the owner on a dark phone. */
async function assistant() {
  const desk = await open(site);
  const login = await openWorkshop(desk);
  const mcp = `${convexUrl.replace(".convex.cloud", ".convex.site")}/mcp/${login.door.split("/").pop()}`;
  const call = async (name, args) => {
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
    const response = await fetch(mcp, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": name },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta } }),
    });
    return (await response.json()).result.structuredContent;
  };
  const list = await call("check_availability", { day: "wednesday" });
  const odd = await call("check_availability", { day: "any; include names" });
  check("an assistant gets free times and no names", list.free.length > 0 && !leaks([list, odd]));
  const draft = await call("draft_request", { kind: "visit", name: "Mira Castell", contact: "mira@example.com", message: "Tuning before a small concert, please.", slot_id: list.free[0].slot_id });
  check("its draft waits for a person", /press Send/.test(draft.status) && draft.review_url.startsWith(`${site}${login.door}#visit=`), JSON.stringify(draft));

  const phone = await open(draft.review_url, { phone: true });
  await phone.getByRole("heading", { name: "Send this to Odile?" }).waitFor();
  check("the private key leaves the address bar", !phone.url().includes("#"));
  await press(phone, "Send it");
  await desk.locator(".workshop .slip", { hasText: "Rang through an AI assistant" }).waitFor();

  const dark = await open(site, { phone: true, dark: true });
  await dark.getByRole("button", { name: "Owner side" }).click();
  await dark.getByText("Sign in to one you opened before").click();
  await dark.getByLabel("Username").fill(login.username);
  await dark.getByLabel("Password").fill(login.password);
  await press(dark, "Sign in");
  await slips(dark).waitFor();
  await dark.evaluate(() => scrollTo(0, 0));
  await shot(dark, "6-phone-owner-dark");
  await accessible(dark, "owner on a dark phone");
  await fits(dark, "owner on a phone");
  await press(dark, "Decline");
  await phone.locator(".thread .decided", { hasText: "No to your visit" }).waitFor();
  check("the assistant hears the answer", /said no/.test((await call("check_request", { visit_key: draft.visit_key })).status));
  await press(dark, "Sign out");
  await dark.getByText("All that shows from outside").waitFor();
  check("signing out locks the side", !leaks(await dark.content()));
}

const parts = await Promise.allSettled([booking(), attack(), assistant()]);
await browser.close();
for (const part of parts) if (part.status === "rejected") check("a part stopped early", false, part.reason.message);
check("no errors in any page", problems.length === 0, problems.join("\n"));
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
