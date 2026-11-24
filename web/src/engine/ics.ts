/** A calendar file for "come back to reveal" (RFC 5545). It contains times and the page link only, never the run. */
export type ReminderInput = { uid: string; start: bigint; deadline: bigint; title: string; description: string; url: string; now?: number };

const stamp = (unixSeconds: bigint | number) =>
  new Date(Number(unixSeconds) * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 octets are folded, without cutting a UTF-8 character. */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** The event covers the reveal window: the first second a reveal works (end + 1) to the deadline. */
export function revealReminderIcs(i: ReminderInput): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//COIN-OP//Reveal reminder//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${esc(i.uid)}`,
    `DTSTAMP:${stamp(Math.floor((i.now ?? Date.now()) / 1000))}`,
    `DTSTART:${stamp(i.start + 1n)}`,
    `DTEND:${stamp(i.deadline)}`,
    `SUMMARY:${esc(i.title)}`,
    `DESCRIPTION:${esc(i.description)}`,
    `URL:${i.url.replace(/[\r\n]/g, "")}`,
    ...alarm("PT0S", "START", i.title),
    ...alarm("-PT1H", "END", i.title),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

const alarm = (trigger: string, related: "START" | "END", title: string) => [
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  `DESCRIPTION:${esc(title)}`,
  `TRIGGER;RELATED=${related}:${trigger}`,
  "END:VALARM",
];
