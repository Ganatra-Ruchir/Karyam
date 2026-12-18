//path : frontend/src/components/analytics/DateRangePicker.tsx
"use client";

import * as React from "react";
import { CalendarIcon, X } from "lucide-react";
import { addDays, format, startOfMonth, endOfMonth, subMonths, startOfYear } from "date-fns";
import { DateRange } from "react-day-picker";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * A picked day as the YYYY-MM-DD the report endpoints take. The calendar hands
 * back local midnight; `toISOString()` turned that into the previous day for
 * anyone east of UTC, so the range lost its first day.
 */
export const toDayParam = (date?: Date): string | undefined =>
  date ? format(date, "yyyy-MM-dd") : undefined;

interface DateRangePickerProps {
  value: DateRange | undefined;
  onChange: (value: DateRange | undefined) => void;
  className?: string;
}

const PRESETS: Array<{ key: string; label: string; range: (today: Date) => DateRange }> = [
  // "Last N days" includes today, so it starts N-1 days back.
  { key: "last7", label: "Last 7 days", range: (t) => ({ from: addDays(t, -6), to: t }) },
  { key: "last30", label: "Last 30 days", range: (t) => ({ from: addDays(t, -29), to: t }) },
  { key: "last90", label: "Last 90 days", range: (t) => ({ from: addDays(t, -89), to: t }) },
  { key: "thisMonth", label: "This month", range: (t) => ({ from: startOfMonth(t), to: t }) },
  {
    key: "lastMonth",
    label: "Last month",
    range: (t) => ({ from: startOfMonth(subMonths(t, 1)), to: endOfMonth(subMonths(t, 1)) }),
  },
  { key: "thisYear", label: "This year", range: (t) => ({ from: startOfYear(t), to: t }) },
];

export default function DateRangePicker({ value, onChange, className }: DateRangePickerProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [preset, setPreset] = React.useState<string>("");

  const applyPreset = (key: string) => {
    const found = PRESETS.find(p => p.key === key);
    if (!found) return;
    setPreset(key);
    onChange(found.range(new Date()));
    setIsOpen(false);
  };

  const label = value?.from
    ? value.to
      ? `${format(value.from, "dd MMM yyyy")} – ${format(value.to, "dd MMM yyyy")}`
      : format(value.from, "dd MMM yyyy")
    : "Pick a date range";

  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className={cn(
              "w-full sm:w-[260px] justify-start text-left font-normal",
              !value?.from && "text-muted-foreground"
            )}
          >
            <CalendarIcon className="mr-2 h-4 w-4" />
            <span className="truncate">{label}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end">
          <div className="p-3 border-b border-border">
            <Select value={preset} onValueChange={applyPreset}>
              <SelectTrigger aria-label="Preset period">
                <SelectValue placeholder="Select preset period" />
              </SelectTrigger>
              <SelectContent>
                {PRESETS.map(p => (
                  <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Calendar
            initialFocus
            mode="range"
            defaultMonth={value?.from}
            selected={value}
            onSelect={(range) => {
              setPreset("");
              // Clicking the only selected day clears the range; keep that a
              // clear rather than snapping to today.
              onChange(range?.from ? range : undefined);
              if (range?.from && range?.to) setIsOpen(false);
            }}
            numberOfMonths={2}
          />
        </PopoverContent>
      </Popover>
      {value?.from && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Clear date range"
          onClick={() => {
            setPreset("");
            onChange(undefined);
          }}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}
