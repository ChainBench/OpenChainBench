export const DAY_MS = 86_400_000;

export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) =>
  isoDay(Date.parse(day) + n * DAY_MS);
