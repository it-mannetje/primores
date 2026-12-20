export interface HighlightEvent {
  id: number;
  person_name: string | null;
  date_year: number;
  date_month: number | null;
  date_day: number | null;
  title: string;
  photo_filename: string | null;
}

export interface Highlight<E extends HighlightEvent = HighlightEvent> {
  event: E;
  yearsAgo: number;
}

export interface Highlights<E extends HighlightEvent = HighlightEvent> {
  /** "Op deze dag": same month and day as today, in any year. */
  onThisDay: Highlight<E>[];
  /** "Deze maand": events in the current month (only used when nothing happened on this exact day). */
  thisMonth: Highlight<E>[];
  /** "Jubilea": events whose anniversary this year is a multiple of 5 (5, 10, 15 ... years ago). */
  anniversaries: Highlight<E>[];
}

const MAX_PER_GROUP = 6;

/** Shifts the list by the day of the month so a busy month shows different events on different days. */
function rotate<T>(items: T[], by: number): T[] {
  if (items.length === 0) return items;
  const n = by % items.length;
  return [...items.slice(n), ...items.slice(0, n)];
}

export function pickHighlights<E extends HighlightEvent>(
  events: E[],
  today: { year: number; month: number; day: number },
): Highlights<E> {
  const withAge = (e: E): Highlight<E> => ({ event: e, yearsAgo: today.year - e.date_year });
  const past = events.filter((e) => e.date_year < today.year).map(withAge);

  const onThisDay = past.filter(
    (h) => h.event.date_month === today.month && h.event.date_day === today.day,
  );
  const monthMatches = past.filter((h) => h.event.date_month === today.month && !onThisDay.includes(h));
  const thisMonth = onThisDay.length === 0 ? monthMatches : [];
  const shown = new Set([...onThisDay, ...thisMonth].map((h) => h.event.id));
  const anniversaries = past.filter((h) => h.yearsAgo % 5 === 0 && !shown.has(h.event.id));

  const pick = (list: Highlight<E>[]) => rotate(list, today.day).slice(0, MAX_PER_GROUP);
  return {
    onThisDay: pick(onThisDay),
    thisMonth: pick(thisMonth),
    anniversaries: pick(anniversaries),
  };
}

/** Today's date in the club's time zone (the server runs in UTC). */
export function todayInAmsterdam(now = new Date()) {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .split('-')
    .map(Number);
  return { year, month, day };
}
