import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chipBackground, chipTextColor, initials } from "@/lib/brand";
import { chipFill } from "@/lib/logo-chip";
import { logoPath } from "@/lib/logo-manifest";
import { TEXT } from "./fonts";
import { LOGO_CHIP, THEMES, type CardLook } from "./theme";

const RASTER_SIGNATURES = [
  { mime: "image/png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { mime: "image/jpeg", bytes: Buffer.from([0xff, 0xd8, 0xff]) },
];

function decodableMime(path: string, file: Buffer): string | null {
  if (extname(path).toLowerCase() === ".svg") return "image/svg+xml";
  const match = RASTER_SIGNATURES.find(({ bytes }) =>
    file.subarray(0, bytes.length).equals(bytes),
  );
  return match?.mime ?? null;
}

function readLogo(slug: string): string | null {
  const path = logoPath(slug);
  if (!path) return null;
  try {
    const file = readFileSync(join(process.cwd(), "public", path));
    const mime = decodableMime(path, file);
    return mime ? `data:${mime};base64,${file.toString("base64")}` : null;
  } catch (err) {
    console.error(`[share-card] logo ${path} unreadable:`, err);
    return null;
  }
}

const logos = new Map<string, string | null>();

function logoUrl(slug: string): string | null {
  const known = logos.get(slug);
  if (known !== undefined) return known;
  const url = readLogo(slug);
  logos.set(slug, url);
  return url;
}

type LogoProps = { slug: string; name: string; size: number; look: CardLook };

function InitialsChip({ slug, name, size, look }: LogoProps) {
  const { scaled } = look;
  const brand = chipBackground(slug);
  const dark = chipTextColor(slug) === "var(--color-ink)";
  return (
    <div
      style={scaled({
        display: "flex",
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: size / 2,
        background: brand.startsWith("#") ? brand : THEMES.light.soft,
        color: dark ? THEMES.light.ink : LOGO_CHIP,
        alignItems: "center",
        justifyContent: "center",
        fontFamily: TEXT,
        fontSize: Math.round(size * 0.4),
        fontWeight: 600,
      })}
    >
      {initials(name)}
    </div>
  );
}

export function CardLogo({ slug, name, size, look }: LogoProps) {
  const { theme, scaled } = look;
  const url = logoUrl(slug);
  if (!url)
    return <InitialsChip slug={slug} name={name} size={size} look={look} />;
  return (
    <div
      style={scaled({
        display: "flex",
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: size / 2,
        background: chipFill(slug) ?? LOGO_CHIP,
        boxShadow: `0 0 0 1px ${theme.rule}`,
        overflow: "hidden",
      })}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        style={scaled({ width: size, height: size, objectFit: "contain" })}
      />
    </div>
  );
}

export function siteMark(ink: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><mask id="m"><rect width="100" height="100" fill="white"/><ellipse cx="45" cy="50" rx="22" ry="40" fill="black"/><rect x="45" y="38" width="55" height="24" fill="black"/></mask><circle cx="45" cy="50" r="45" fill="${ink}" mask="url(#m)"/><path d="M65 0H100V35Z" fill="#a0a0a0"/><path d="M65 100H100V65Z" fill="#a0a0a0"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
