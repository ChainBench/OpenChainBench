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

export const exportOf = (...rows: string[]) => [HEADER, ...rows].join("\n");
