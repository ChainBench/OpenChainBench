export type CardImage = { blob: Blob } | { problem: string };

const TOO_MANY = "Too many images at once. Wait a minute, then download again.";
const NOT_MADE =
  "The image could not be made. Download again, or pick another layout.";
const NO_ANSWER =
  "The site did not answer. Check your connection, then download again.";

export async function fetchCard(url: string): Promise<CardImage> {
  try {
    const res = await fetch(url);
    if (res.ok) return { blob: await res.blob() };
    console.error(`[share-card] download answered ${res.status}`);
    return { problem: res.status === 429 ? TOO_MANY : NOT_MADE };
  } catch (err) {
    console.error("[share-card] download failed:", err);
    return { problem: NO_ANSWER };
  }
}
