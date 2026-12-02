/**
 * Minimal 5-field cron matcher. No external dependency: a scheduled job is
 * minute, hour, day-of-month, month, day-of-week. Supports stars, lists
 * (1,15), ranges (1-5), steps, and the usual day-of-week numbering where both
 * 0 and 7 mean Sunday.
 *
 * Day-of-month and day-of-week follow cron's OR rule: when both are
 * restricted, a date matches if either one does.
 */

const FIELD_COUNT = 5;
const FIELD_LIMITS: Array<readonly [number, number]> = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7], // day of week; 7 normalises to Sunday
];

export interface CronExpr {
  /** True when the field is unrestricted (`*`), so the DOM/DOW OR rule can tell them apart. */
  any: boolean[];
  match: Array<(value: number) => boolean>;
}

function expand(token: string, min: number, max: number): number[] | null {
  const stepSplit = token.split("/");
  if (stepSplit.length > 2) return null;
  const [range, stepText] = stepSplit as [string, string?];
  let step = 1;
  if (stepText !== undefined) {
    if (!/^\d+$/.test(stepText)) return null;
    step = Number(stepText);
    if (step < 1) return null;
  }

  let from = min;
  let to = max;
  if (range !== "*") {
    const bounds = range.split("-");
    if (bounds.length > 2) return null;
    if (!bounds.every((part) => /^\d+$/.test(part))) return null;
    from = Number(bounds[0]);
    to = bounds.length === 2 ? Number(bounds[1]) : stepText !== undefined ? max : from;
    if (from < min || to > max || from > to) return null;
  } else if (stepText === undefined) {
    return null; // caller treats a bare `*` as "match everything"
  }

  const values: number[] = [];
  for (let value = from; value <= to; value += step) values.push(value);
  return values;
}

/** Parse a cron expression, or return null when it is not valid. */
export function parseCron(expr: string): CronExpr | null {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== FIELD_COUNT) return null;

  const any: boolean[] = [];
  const sets: Array<Set<number>> = [];
  for (let i = 0; i < FIELD_COUNT; i++) {
    const field = fields[i]!;
    const [min, max] = FIELD_LIMITS[i]!;
    const set = new Set<number>();
    if (field === "*") {
      any.push(true);
      sets.push(set);
      continue;
    }
    any.push(false);
    for (const token of field.split(",")) {
      if (!token) return null;
      const values = expand(token, min, max);
      if (!values || values.length === 0) return null;
      for (const value of values) set.add(i === 4 && value === 7 ? 0 : value);
    }
    sets.push(set);
  }

  return {
    any,
    match: sets.map((set, i) => (value: number) => any[i] || set.has(value)),
  };
}

/** Whether `expr` matches the local-time fields of `date`. */
export function cronMatches(expr: CronExpr, date: Date): boolean {
  const minute = date.getMinutes();
  const hour = date.getHours();
  const day = date.getDate();
  const month = date.getMonth() + 1;
  const weekday = date.getDay();
  if (!expr.match[0]!(minute) || !expr.match[1]!(hour) || !expr.match[3]!(month)) return false;
  // Cron ORs the two day fields once both are pinned down; otherwise each applies on its own.
  if (!expr.any[2] && !expr.any[4]) return expr.match[2]!(day) || expr.match[4]!(weekday);
  return expr.match[2]!(day) && expr.match[4]!(weekday);
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Next minute strictly after `from` at which `expr` matches, or null when
 * nothing matches within the coming week. The current minute is excluded so a
 * job that just fired does not immediately schedule itself again.
 */
export function nextRun(expr: CronExpr, from: Date): Date | null {
  const cursor = new Date(from.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  const deadline = from.getTime() + WEEK_MS;
  while (cursor.getTime() <= deadline) {
    if (cronMatches(expr, cursor)) return new Date(cursor.getTime());
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}
