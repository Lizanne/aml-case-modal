import { Injectable } from '@angular/core';
import { MatDateFormats, NativeDateAdapter } from '@angular/material/core';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Dates as this back office writes them: "04 Dec 2026", day first.
 *
 * Material's native adapter hands typed text to Date.parse, which reads
 * 04/12/2026 the American way - 12 April. On a compliance screen a date must
 * mean one day to everyone, so this reads day / month / year and nothing else:
 * "04/12/2026", "4.12.26", "4 Dec 2026", "04 December 2026".
 */
@Injectable()
export class UkDateAdapter extends NativeDateAdapter {
  override getFirstDayOfWeek(): number {
    return 1;
  }

  override parse(value: unknown): Date | null {
    if (value instanceof Date) return value;
    if (typeof value !== 'string') return null;
    const text = value.trim().toLowerCase();
    if (!text) return null;
    const parts = /^(\d{1,2})[\s./-]+(\d{1,2}|[a-z]{3,9})[\s./-]+(\d{2}|\d{4})$/.exec(text);
    // Not a date: an invalid Date, so the field reports an error rather than
    // quietly emptying itself.
    if (!parts) return this.invalid();
    const day = Number(parts[1]);
    const month = /^\d/.test(parts[2]) ? Number(parts[2]) - 1 : MONTHS.indexOf(parts[2].slice(0, 3));
    const year = parts[3].length === 2 ? 2000 + Number(parts[3]) : Number(parts[3]);
    if (month < 0 || month > 11) return this.invalid();
    const date = new Date(year, month, day);
    // 31/02 rolls over to March: refuse it instead.
    return date.getMonth() === month && date.getDate() === day ? date : this.invalid();
  }
}

/** "04 Dec 2026" in the field, the same as the stamps in the tables. */
export const UK_DATE_FORMATS: MatDateFormats = {
  parse: { dateInput: null },
  display: {
    dateInput: { day: '2-digit', month: 'short', year: 'numeric' },
    monthYearLabel: { month: 'short', year: 'numeric' },
    dateA11yLabel: { day: 'numeric', month: 'long', year: 'numeric' },
    monthYearA11yLabel: { month: 'long', year: 'numeric' },
  },
};
