import {
  ShadowingDayPlan,
  ShadowingStore,
  ShadowingWeekPlan,
  VocabItem,
} from '../types/tutor';

const WEEKDAY_LABELS = ['週一', '週二', '週三', '週四', '週五'];

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(d: Date, delta: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
  return copy;
}

/**
 * Returns Monday (YYYY-MM-DD) of the Mon–Sun week containing `date`.
 * On Sunday, that's 6 days earlier (the week ending today so weekend make-up works).
 */
export function getMondayStr(date: Date = new Date()): string {
  const day = date.getDay(); // 0=Sun, 1=Mon ... 6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  return toDateStr(addDays(date, diff));
}

/**
 * Returns next week's Monday (YYYY-MM-DD). On Sunday evening, this is tomorrow (Monday)!
 */
export function getNextMondayStr(date: Date = new Date()): string {
  const currentMon = parseDateStr(getMondayStr(date));
  return toDateStr(addDays(currentMon, 7));
}

export function getSundayStrFromMonday(mondayStr: string): string {
  return toDateStr(addDays(parseDateStr(mondayStr), 6));
}

export function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parseInt(parts[1], 10)}/${parseInt(parts[2], 10)}`;
}

/**
 * Shuffles and distributes extracted words evenly across Mon–Fri (5 days)
 * with `wordsPerDay` words per day (wrapping/repeating cleanly if the pool is small).
 */
export function buildWeekPlan(params: {
  weekStart: string;
  sourceTitle: string;
  words: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
  wordsPerDay: number;
  shuffle?: boolean;
}): ShadowingWeekPlan {
  const { weekStart, sourceTitle, words, wordsPerDay, shuffle = true } = params;
  const pool = [...words];
  if (shuffle) {
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
  }

  const monday = parseDateStr(weekStart);
  const perDay = Math.max(2, Math.min(8, wordsPerDay || 4));
  const days: ShadowingDayPlan[] = [];

  for (let i = 0; i < 5; i += 1) {
    const dateStr = toDateStr(addDays(monday, i));
    const dayWords: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[] = [];
    if (pool.length > 0) {
      for (let k = 0; k < perDay; k += 1) {
        const idx = (i * perDay + k) % pool.length;
        const candidate = pool[idx];
        if (!dayWords.some((w) => w.word.toLowerCase() === candidate.word.toLowerCase())) {
          dayWords.push(candidate);
        }
      }
    }
    days.push({
      dateStr,
      weekdayLabel: WEEKDAY_LABELS[i],
      words: dayWords,
    });
  }

  return {
    weekStart,
    weekEnd: getSundayStrFromMonday(weekStart),
    sourceTitle: sourceTitle.trim() || `週計畫 (${formatShortDate(weekStart)})`,
    wordsPerDay: perDay,
    createdAt: Date.now(),
    days,
  };
}

/**
 * After a week finishes (past Sunday), automatically deletes all generated shadowing passages
 * from that week and returns its vocabulary words to be archived into 《我的單字庫》,
 * while keeping `completedDates` forever for the calendar check-in view.
 */
export function pruneExpiredShadowingWeeks(
  store: ShadowingStore,
  todayStr: string = toDateStr(new Date())
): {
  nextStore: ShadowingStore;
  archivedWords: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
  prunedWeekCount: number;
} {
  const nextWeeks: Record<string, ShadowingWeekPlan> = {};
  const archivedWords: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[] = [];
  let prunedWeekCount = 0;

  for (const [weekKey, week] of Object.entries(store.weeks)) {
    if (week.weekEnd < todayStr) {
      prunedWeekCount += 1;
      for (const day of week.days) {
        for (const w of day.words) {
          archivedWords.push({
            ...w,
            source: w.source || `影子練習・${week.sourceTitle}`,
          });
        }
      }
    } else {
      nextWeeks[weekKey] = week;
    }
  }

  if (prunedWeekCount === 0) {
    return { nextStore: store, archivedWords: [], prunedWeekCount: 0 };
  }

  return {
    nextStore: {
      weeks: nextWeeks,
      completedDates: store.completedDates,
    },
    archivedWords,
    prunedWeekCount,
  };
}

export function buildMonthCalendarGrid(year: number, monthIndex: number): (string | null)[] {
  const firstDay = new Date(year, monthIndex, 1);
  const lastDay = new Date(year, monthIndex + 1, 0);
  // Monday-first grid: Mon=0 .. Sun=6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const cells: (string | null)[] = [];
  for (let i = 0; i < startOffset; i += 1) cells.push(null);
  for (let d = 1; d <= lastDay.getDate(); d += 1) {
    cells.push(toDateStr(new Date(year, monthIndex, d)));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}
