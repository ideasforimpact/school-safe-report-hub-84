
import * as React from "react";
import { format } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import { DateRange } from "react-day-picker";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export interface DatePickerProps {
  date: Date | undefined;
  onChange: (date: Date | undefined) => void;
  className?: string;
  maxDate?: Date;
  placeholderText?: string;
  disableFuture?: boolean;
  disabledDates?: (date: Date) => boolean
}

export function DatePicker({
  date,
  onChange,
  className,
  placeholderText = "Select date of joining",
  disabledDates,
  disableFuture,
}: DatePickerProps) {

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Combine custom disabled dates + future disable
  const combinedDisabled = (d: Date) => {
    if (disableFuture && d > today) return true;
    if (disabledDates && disabledDates(d)) return true;
    return false;
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant={"outline"}
          className={cn(
            "w-full justify-start text-left font-normal",
            !date && "text-muted-foreground",
            className
          )}
        >
          <CalendarIcon className="mr-2 h-4 w-4" />
          {date ? format(date, "PPP") : <span>{placeholderText}</span>}
        </Button>
      </PopoverTrigger>

      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={date}
          onSelect={onChange}
          disabled={combinedDisabled}  
          initialFocus
          className={cn("p-3 pointer-events-auto")}
        />
      </PopoverContent>
    </Popover>
  );
}

export interface DatePickerWithRangeProps {
  date: DateRange | undefined;
  onChange: (date: DateRange | undefined) => void;
  className?: string;
  /** Controlled open state for the popover — omit to let it manage its own
   * (the default, unchanged behavior for existing callers). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function DatePickerWithRange({
  date,
  onChange,
  className,
  open,
  onOpenChange,
}: DatePickerWithRangeProps) {
  return (
    <div className={cn("grid gap-2", className)}>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <Button
            variant={"outline"}
            className={cn(
              "w-full justify-start text-left font-normal",
              !date && "text-muted-foreground"
            )}
          >
            <CalendarIcon className="mr-2 h-4 w-4" />
            {date?.from ? (
              date.to ? (
                <>
                  {format(date.from, "LLL dd, y")} -{" "}
                  {format(date.to, "LLL dd, y")}
                </>
              ) : (
                format(date.from, "LLL dd, y")
              )
            ) : (
              <span>Select date range</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            initialFocus
            mode="range"
            defaultMonth={new Date()}
            selected={date}
            onSelect={onChange}
            numberOfMonths={2}
            className={cn("p-3 pointer-events-auto")}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
