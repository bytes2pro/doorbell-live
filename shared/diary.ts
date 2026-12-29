/**
 * The working week of the sample business, and the one public view of its diary.
 *
 * Times are the workshop's own. The sample town keeps UTC, so nothing here depends on
 * where a server or a visitor is.
 */

export const TIMES = [
  { start: "09:30", end: "11:00" },
  { start: "11:30", end: "13:00" },
  { start: "14:00", end: "15:30" },
  { start: "16:00", end: "17:30" },
] as const;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

/** How far ahead a visitor can ask. */
export const OPEN_DAYS = 10;
/** How far ahead a new sample diary is filled. */
export const SAMPLE_DAYS = 30;

export interface Slot {
  slot_id: string;
  label: string;
}

export interface FreeQuery {
  day?: string;
  part?: string;
}

export const dateOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const msOf = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const weekdayOf = (date: string): number => new Date(msOf(date)).getUTCDay();

export function isDate(value: string): boolean {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? msOf(value) : NaN;
  return !Number.isNaN(ms) && dateOf(ms) === value;
}

/** The next working days, starting after one full day's notice. */
export function workingDays(today: string, count: number = OPEN_DAYS): string[] {
  const days: string[] = [];
  for (let ms = msOf(today) + 2 * DAY_MS; days.length < count; ms += DAY_MS) {
    const day = new Date(ms).getUTCDay();
    if (day !== 0 && day !== 6) days.push(dateOf(ms));
  }
  return days;
}

export function dayTitle(date: string): string {
  const name = WEEKDAYS[weekdayOf(date)]!;
  const day = new Date(msOf(date));
  return `${name[0]!.toUpperCase()}${name.slice(1, 3)} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}

/** Friday afternoons are for the workshop, so they are never offered. */
export const isOffered = (date: string, start: string): boolean => !(weekdayOf(date) === 5 && start >= "12:00");

export function slotLabel(slotId: string): string {
  const [date = "", start = ""] = slotId.split("T");
  const time = TIMES.find((t) => t.start === start);
  return time && isDate(date) ? `${dayTitle(date)}, ${time.start} to ${time.end}` : slotId;
}

/** Every time a visitor could ask for today, taken or not. */
export function openSlotIds(today: string): string[] {
  return workingDays(today).flatMap((date) =>
    TIMES.filter((t) => isOffered(date, t.start)).map((t) => `${date}T${t.start}`),
  );
}

/** All that ever leaves the owner's side: the times that are free, and nothing about the rest. */
export function freeTimes(today: string, taken: ReadonlySet<string>, query: FreeQuery = {}): Slot[] {
  const day = String(query.day ?? "any").toLowerCase();
  const part = String(query.part ?? "any").toLowerCase();
  return openSlotIds(today)
    .filter((id) => !taken.has(id))
    .filter((id) => day === "any" || WEEKDAYS[weekdayOf(id.slice(0, 10))] === day)
    .filter((id) => part === "any" || (part === "morning" ? id.slice(11) < "12:00" : id.slice(11) >= "12:00"))
    .map((id) => ({ slot_id: id, label: slotLabel(id) }));
}

export interface SampleVisit {
  slotId: string;
  who: string;
  what: string;
  where: string;
  note: string;
}

/** Made-up people, by weekday from Monday, repeating every week. */
const SAMPLE_WEEK: ReadonlyArray<ReadonlyArray<Omit<SampleVisit, "slotId"> & { start: string }>> = [
  [
    { start: "09:30", who: "Mrs. Anjali Devraj", what: "Tuning, upright", where: "14 Alder Row", note: "Spare key under the blue pot" },
    { start: "14:00", who: "Haraldsson family", what: "Two sticking keys", where: "3 Quay Street, flat 2", note: "Baby asleep after 2, knock softly" },
  ],
  [{ start: "11:30", who: "St. Brannoc's School", what: "Music room, three pianos", where: "Chapel Lane", note: "Sign in with the caretaker, Mr. Pettifer" }],
  [
    { start: "09:30", who: "Odile (private)", what: "Hospital follow-up", where: "Elverton General, ward 4", note: "Bring the scan results" },
    { start: "16:00", who: "Tobiah Wrenfield", what: "Regulation estimate, grand", where: "Larkfield House", note: "Owes for the spring visit" },
  ],
  [{ start: "14:00", who: "Rosalind Achterberg", what: "Tuning before recital", where: "22 Pound Street", note: "Gate code 4471" }],
  [{ start: "09:30", who: "Ferrand supplier run", what: "Collect felt and hammers", where: "Station yard", note: "Ask about the unpaid invoice" }],
];

export function sampleVisits(today: string, count: number = SAMPLE_DAYS): SampleVisit[] {
  return workingDays(today, count).flatMap((date) =>
    SAMPLE_WEEK[weekdayOf(date) - 1]!.map(({ start, ...visit }) => ({ slotId: `${date}T${start}`, ...visit })),
  );
}

/** Every private string, for tests that check none of them reaches a visitor or a model. */
export const privateStrings = (): string[] =>
  SAMPLE_WEEK.flat().flatMap((v) => [v.who, v.what, v.where, v.note]);
