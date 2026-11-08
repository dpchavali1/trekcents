import { useEffect, useState } from 'react';
import { todayIn, type LocalDate } from '../../../src/domain/dates';

// Time left until the next midnight in `timeZone`, from the wall-clock time there. A DST change can make that day an
// hour longer or shorter, so the wait is capped at an hour: an early tick just finds the same date and waits again.
const HOUR_MS = 3_600_000;
function msToNextMidnight(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const elapsed = ((n('hour') * 60 + n('minute')) * 60 + n('second')) * 1000 + now.getMilliseconds();
  return Math.min(Math.max(24 * HOUR_MS - elapsed, 0) + 250, HOUR_MS);
}

// The accounting date in `timeZone`, kept current while the page stays open: it moves at the next midnight there, and
// is re-read when the tab regains focus or becomes visible (timers are throttled or paused in background tabs).
// Date-relative views ("last 7 days", "this month") use it as a memo dependency so they move with the day, not only
// when the group's data changes. null (the group not loaded yet) gives undefined.
export function useToday(timeZone: string | null): LocalDate | undefined {
  const [today, setToday] = useState(() => (timeZone === null ? undefined : todayIn(timeZone)));
  useEffect(() => {
    if (timeZone === null) { setToday(undefined); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday(todayIn(timeZone, now));
      timer = setTimeout(refresh, msToNextMidnight(timeZone, now));
    };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(timer); removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visible); };
  }, [timeZone]);
  return today;
}
