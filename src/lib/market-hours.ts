export type UsMarketSession = "pre" | "regular" | "post" | "closed";

// NYSE full closures. Early-close days still scan; the quotes simply stop updating.
const FULL_CLOSURES = new Set([
  "2026-01-01",
  "2026-01-19",
  "2026-02-16",
  "2026-04-03",
  "2026-05-25",
  "2026-06-19",
  "2026-07-03",
  "2026-09-07",
  "2026-11-26",
  "2026-12-25",
  "2027-01-01",
  "2027-01-18",
  "2027-02-15",
  "2027-03-26",
  "2027-05-31",
  "2027-06-18",
  "2027-07-05",
  "2027-09-06",
  "2027-11-25",
  "2027-12-24",
]);

const newYorkFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function newYorkClock(now = new Date()) {
  const parts = Object.fromEntries(newYorkFormatter.formatToParts(now).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return {
    weekday: parts.weekday ?? "",
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function isClosedDay(clock: ReturnType<typeof newYorkClock>) {
  return clock.weekday === "Sat" || clock.weekday === "Sun" || FULL_CLOSURES.has(clock.date);
}

export function getUsMarketSession(now = new Date()): UsMarketSession {
  const clock = newYorkClock(now);
  if (isClosedDay(clock)) return "closed";
  if (clock.minutes >= 9 * 60 + 30 && clock.minutes < 16 * 60) return "regular";
  if (clock.minutes >= 4 * 60 && clock.minutes < 9 * 60 + 30) return "pre";
  if (clock.minutes >= 16 * 60 && clock.minutes < 20 * 60) return "post";
  return "closed";
}

// Cron is UTC and cannot follow EST/EDT. The workflow runs a wide weekday
// window; this check keeps the actual provider scan inside the cash session.
export function shouldRunScheduledScan(now = new Date()) {
  const clock = newYorkClock(now);
  if (isClosedDay(clock)) return false;
  return clock.minutes >= 9 * 60 + 25 && clock.minutes < 16 * 60 + 20;
}
