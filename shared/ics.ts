/** A calendar file for an approved visit. Times are local, with no time zone. */
const escape = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");

export function calendarFile(input: { id: string; slot_id: string; name: string; message: string; stamp: Date }): string {
  const start = input.slot_id.replace(/[-:]/g, "") + "00";
  const [date, time] = input.slot_id.split("T") as [string, string];
  const [hours, minutes] = time.split(":").map(Number) as [number, number];
  const endTotal = hours * 60 + minutes + 90;
  const end = `${date.replace(/-/g, "")}T${String(Math.floor(endTotal / 60)).padStart(2, "0")}${String(endTotal % 60).padStart(2, "0")}00`;
  const stamp = input.stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Bytes2Pro//Doorbell//EN",
    "BEGIN:VEVENT",
    `UID:${input.id}@doorbell.example`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escape(`Piano visit: ${input.name}`)}`,
    `DESCRIPTION:${escape(input.message)}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
