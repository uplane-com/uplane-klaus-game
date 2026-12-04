/**
 * Christmas season: decorations, hats and gift-wrapped assets from December 1
 * to January 6 (San Francisco date). `?xmas` / `?xmas=on` forces them on,
 * `?xmas=off` turns them off (e.g. on one TV).
 */

const TIME_ZONE = 'America/Los_Angeles';
const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric' });

/** Calendar date in San Francisco. */
export function sfDate(date = new Date()) {
  const parts = dateFmt.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

/** "2026-12-24": changes at midnight in San Francisco. */
export function sfDayKey(date = new Date()) {
  const { y, m, d } = sfDate(date);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function inChristmasSeason(date = new Date()) {
  const { m, d } = sfDate(date);
  return m === 12 || (m === 1 && d <= 6);
}

const override = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('xmas');
const forced = override === null ? null : override !== 'off' && override !== '0' && override !== 'false';

/** Floor space the lobby Christmas tree and its presents take up (square, world units). */
export const TREE_FOOTPRINT = 4.3;

/** Decorations on for this page load. */
export const XMAS = forced ?? inChristmasSeason();

/** The season started or ended since the page loaded (and no `?xmas` override): reload to switch. */
export function seasonChanged(date = new Date()) {
  return forced === null && inChristmasSeason(date) !== XMAS;
}

/** Short greeting for the HUD clock: a countdown, then the holidays. */
export function seasonGreeting(date = new Date()) {
  const { y, m, d } = sfDate(date);
  if (m === 12 && d === 24) return '🎄 Christmas Eve';
  if (m === 12 && (d === 25 || d === 26)) return '🎄 Merry Christmas';
  if (m === 12 && d > 26) return '🎆 Happy holidays';
  if (m === 1 && d <= 6) return '🎆 Happy New Year';
  const days = Math.round((Date.UTC(y, 11, 25) - Date.UTC(y, m - 1, d)) / 86_400_000);
  return `🎄 ${days} days to Christmas`;
}

/**
 * Counts something per San Francisco day (tasks finished today). Kept in this
 * browser, so a TV that reloads keeps its count; starts over at midnight.
 */
export class DailyCounter {
  private day = sfDayKey();
  value: number;

  constructor(private readonly name: string) {
    this.value = this.load();
  }

  private get key() {
    return `${this.name}:${this.day}`;
  }

  private load() {
    try {
      return Number(localStorage.getItem(this.key)) || 0;
    } catch {
      return 0;
    }
  }

  add(n = 1) {
    this.current();
    this.value += n;
    try {
      localStorage.setItem(this.key, String(this.value));
    } catch {
      // Private window or blocked storage: count for this page load only.
    }
  }

  /** The count for today (0 again after midnight). */
  current() {
    const day = sfDayKey();
    if (day !== this.day) {
      try {
        localStorage.removeItem(this.key);
      } catch {
        // ignore
      }
      this.day = day;
      this.value = 0;
    }
    return this.value;
  }
}
