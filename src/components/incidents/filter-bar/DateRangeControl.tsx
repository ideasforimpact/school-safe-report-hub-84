import React, { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { Calendar as CalendarIcon, ChevronDown, X } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DatePickerWithRange } from '@/components/ui/date-picker';
import { formatDate } from '@/lib/Dateformat';
import { cn } from '@/lib/utils';
import {
  DatePreset,
  DATE_PRESET_LABELS,
  presetToRange,
  rangeToPreset,
  resolveDateSpan,
  type DateSpan,
} from './dateRangePresets';

interface DateRangeControlProps {
  dateFrom?: string;
  dateTo?: string;
  /** Which relative preset (if any) is actually behind dateFrom/dateTo —
   * see ServerFilters.datePreset for why this is tracked separately from
   * the raw dates. */
  datePreset?: 'last7' | 'last30' | 'last90';
  onChange: (next: { dateFrom: string; dateTo: string; datePreset?: 'last7' | 'last30' | 'last90' }) => void;
  /** "button" = compact trigger for the search row; "inline" = full-width select for the Filters panel */
  variant?: 'button' | 'inline';
  helperText?: string;
  /** Real min/max incident date across everything the user can see — used so
   * "All time" reads the actual data span instead of ever being blank. */
  dataSpan?: DateSpan;
  /** Fires whenever "Custom" is picked (true) or a different preset is
   * chosen instead (false). Lets a parent with an explicit Apply/Save step
   * block that action while the user has landed on "Custom" but hasn't
   * actually picked dates yet — otherwise it would silently save/apply as
   * "All time" instead of the custom range they thought they were setting. */
  onPendingCustomChange?: (pending: boolean) => void;
}

const PRESET_OPTIONS: DatePreset[] = ['all', 'last7', 'last30', 'last90', 'custom'];

const DateRangeControl: React.FC<DateRangeControlProps> = ({
  dateFrom = '',
  dateTo = '',
  datePreset,
  onChange,
  variant = 'button',
  helperText,
  dataSpan,
  onPendingCustomChange,
}) => {
  // An empty dateFrom/dateTo is indistinguishable from "All time" once it
  // round-trips through the filters object, so picking "Custom" before any
  // dates are chosen needs its own local flag — otherwise the preset select
  // snaps straight back to "All time" and the custom date box disappears.
  const [pendingCustom, setPendingCustom] = useState(false);
  // Opens the custom date box's calendar automatically the moment "Custom"
  // is picked, instead of making that a second, separate click.
  const [calendarOpen, setCalendarOpen] = useState(false);
  const openCalendarAfterMenuCloses = useRef(false);
  // Prefer the remembered preset over re-deriving one from the raw dates —
  // a relative preset's frozen dateFrom stops numerically matching "today
  // minus N days" the moment a day passes, which would otherwise make it
  // fall through to "custom" forever.
  const derivedPreset = datePreset ?? rangeToPreset(dateFrom, dateTo);
  const preset = pendingCustom ? 'custom' : derivedPreset;

  const handlePresetChange = (value: string) => {
    const next = value as DatePreset;
    if (next === 'custom') {
      setPendingCustom(true);
      onPendingCustomChange?.(true);
      openCalendarAfterMenuCloses.current = true;
      return;
    }
    setPendingCustom(false);
    setCalendarOpen(false);
    onPendingCustomChange?.(false);
    const range = presetToRange(next);
    const nextPreset = next === 'last7' || next === 'last30' || next === 'last90' ? next : undefined;
    onChange({ ...range, datePreset: nextPreset });
  };

  useEffect(() => {
    if (preset === 'custom' && dateFrom && dateTo) onPendingCustomChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo]);

  const presetName = DATE_PRESET_LABELS[preset];

  let label = presetName;
  if (preset !== 'custom') {
    const { from, to } = resolveDateSpan(dateFrom, dateTo, dataSpan, preset);
    if (from && to) label = `${formatDate(from)} - ${formatDate(to)}`;
    else if (from) label = `From ${formatDate(from)}`;
    else if (to) label = `Until ${formatDate(to)}`;
  } else if (dateFrom && dateTo) {
    label = `${formatDate(dateFrom)} - ${formatDate(dateTo)}`;
  } else if (dateFrom) {
    label = formatDate(dateFrom);
  } else if (dateTo) {
    label = formatDate(dateTo);
  }

  const rangeDisplay = (
    <div
      className={cn(
        'flex items-center gap-2 h-10 px-3 rounded-md border border-input bg-white text-sm text-gray-700',
        variant === 'button' ? 'min-w-[180px]' : 'w-full'
      )}
    >
      {variant === 'button' && <CalendarIcon className="h-4 w-4 text-gray-500 shrink-0" />}
      <span className="truncate">{label}</span>
    </div>
  );

  const presetMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Change date range"
          title="Change date range"
          className="flex items-center justify-center h-10 w-10 shrink-0 rounded-md border border-gray-200 bg-white text-gray-500 hover:text-gray-700 hover:bg-gray-50"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="bg-white border shadow-lg z-50"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (openCalendarAfterMenuCloses.current) {
            openCalendarAfterMenuCloses.current = false;
            setCalendarOpen(true);
          }
        }}
      >
        {PRESET_OPTIONS.map((opt) => (
          <DropdownMenuItem key={opt} onClick={() => handlePresetChange(opt)}>
            {DATE_PRESET_LABELS[opt]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const customPicker = preset === 'custom' && (
    <DatePickerWithRange
      date={
        dateFrom || dateTo
          ? {
              from: dateFrom ? new Date(dateFrom) : new Date(dateTo),
              to: dateTo ? new Date(dateTo) : new Date(dateFrom),
            }
          : undefined
      }
      onChange={(range) => {
        onChange({
          dateFrom: range?.from ? format(range.from, 'yyyy-MM-dd') : '',
          dateTo: range?.to ? format(range.to, 'yyyy-MM-dd') : '',
          datePreset: undefined,
        });
        // A complete range (both ends picked) closes the popover; picking
        // just the start date keeps it open for the end date.
        if (range?.from && range?.to) setCalendarOpen(false);
      }}
      open={calendarOpen}
      onOpenChange={setCalendarOpen}
      className={variant === 'button' ? 'w-64' : 'w-full'}
    />
  );

  const resetButton = preset === 'custom' && (
    <button
      type="button"
      onClick={() => handlePresetChange('all')}
      aria-label="Reset custom date range"
      title="Reset to All time"
      className="flex items-center justify-center h-9 w-9 shrink-0 rounded-md border border-gray-200 bg-white text-gray-400 hover:text-gray-700 hover:bg-gray-50"
    >
      <X className="h-4 w-4" />
    </button>
  );

  const valueBox = preset === 'custom' ? customPicker : rangeDisplay;

  if (variant === 'button') {
    return (
      <div className="flex items-center gap-2">
        {valueBox}
        {presetMenu}
        {resetButton}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">{valueBox}</div>
        {presetMenu}
        {resetButton}
      </div>
      {helperText && (
        <span className="text-xs text-gray-400">{helperText}</span>
      )}
    </div>
  );
};

export default DateRangeControl;
