export const HEADER =
  "Date,Impressions,Likes,Engagements,Bookmarks,Shares,New follows," +
  "Unfollows,Replies,Reposts,Profile visits,Create Post,Video views," +
  "Media views";

export const NOW = Date.parse("2026-03-11T09:00:00Z");

export const row = (
  date: string,
  impressions: number | string,
  engagements = 0,
) => `"${date}",${impressions},0,${engagements}${",0".repeat(10)}`;

export const DAY_MS = 86_400_000;

export const dateOf = (at: number) => {
  const [weekday, day, month, year] = new Date(at).toUTCString().split(" ");
  return `${weekday} ${month} ${Number(day)}, ${year}`;
};

export const exportOf = (...rows: string[]) => [HEADER, ...rows].join("\n");
