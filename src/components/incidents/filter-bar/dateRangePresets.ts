export type DatePreset = 'all' | 'last7' | 'last30' | 'last90' | 'custom';

export const DATE_PRESET_LABELS: Record<DatePreset, string> = {
  all: 'All time',
  last7: 'Last 7 days',
  last30: 'Last 30 days',
  last90: 'Last 90 days',
  custom: 'Custom',
};

const toDateString = (d: Date): string => d.toISOString().slice(0, 10);

const daysAgo = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return toDateString(d);
};

const PRESET_DATE_FROM: Record<Exclude<DatePreset, 'all' | 'custom'>, () => string> = {
  last7: () => daysAgo(7),
  last30: () => daysAgo(30),
  last90: () => daysAgo(90),
};

// The exact span each relative preset covers — lets a frozen `dateFrom` be
// turned back into a complete "from – to" range (via addDays) without ever
// reading today's actual date, so a saved preset's displayed range never
// drifts as real time passes.
export const PRESET_DURATION_DAYS: Record<Exclude<DatePreset, 'all' | 'custom'>, number> = {
  last7: 7,
  last30: 30,
  last90: 90,
};

export function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + n);
  return toDateString(d);
}

export function presetToRange(preset: DatePreset): { dateFrom: string; dateTo: string } {
  if (preset === 'all' || preset === 'custom') return { dateFrom: '', dateTo: '' };
  return { dateFrom: PRESET_DATE_FROM[preset](), dateTo: '' };
}

// Derives which preset a stored dateFrom/dateTo pair corresponds to, so the
// control's closed-state label is always a real preset name (or a custom
// range), never blank.
export function rangeToPreset(dateFrom?: string, dateTo?: string): DatePreset {
  if (!dateFrom && !dateTo) return 'all';
  if (dateTo) return 'custom';
  for (const preset of Object.keys(PRESET_DATE_FROM) as Array<Exclude<DatePreset, 'all' | 'custom'>>) {
    if (dateFrom === PRESET_DATE_FROM[preset]()) return preset;
  }
  return 'custom';
}

export interface DateSpan {
  min: string | null;
  max: string | null;
}

// Resolves the preset (or custom range) into the actual "from – to" span it
// covers, so the closed control always reads real dates instead of just a
// preset name — "All time" reads the true bounds of the client's data.
// Returns nulls for whichever side genuinely has no value (e.g. Aging only
// sets dateTo) rather than guessing one in.
export function resolveDateSpan(
  dateFrom: string | undefined,
  dateTo: string | undefined,
  dataSpan?: DateSpan,
  // The preset the control actually remembers choosing (if any) — takes
  // priority over re-deriving one from dateFrom/dateTo, so a relative
  // preset whose frozen dateFrom no longer matches "today minus N days"
  // still resolves to its real span instead of falling through to custom.
  rememberedPreset?: DatePreset
): { from: string | null; to: string | null } {
  const preset = rememberedPreset ?? rangeToPreset(dateFrom, dateTo);
  if (preset === 'all') {
    return { from: dataSpan?.min ?? null, to: dataSpan?.max ?? null };
  }
  if (preset === 'custom') {
    return { from: dateFrom || null, to: dateTo || null };
  }
  if (!dateFrom) return { from: null, to: null };
  // A relative preset's "to" is always "from + its fixed duration" — never
  // today's actual date, so this never drifts once the filter is reopened
  // on a later day.
  return { from: dateFrom, to: addDays(dateFrom, PRESET_DURATION_DAYS[preset]) };
}
