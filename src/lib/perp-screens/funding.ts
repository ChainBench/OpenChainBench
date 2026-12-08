const HOURS_PER_YEAR = 8760;
const REFERENCE_INTERVAL_HOURS = 8;
const PERCENT = 100;

export type PeriodRate = {
  rate: number;
  intervalHours: number;
};

export function funding8hPct({ rate, intervalHours }: PeriodRate): number {
  return ((rate * REFERENCE_INTERVAL_HOURS) / intervalHours) * PERCENT;
}

export function annualisedPct({ rate, intervalHours }: PeriodRate): number {
  return ((rate * HOURS_PER_YEAR) / intervalHours) * PERCENT;
}
