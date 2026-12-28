import { resolveLogoSlug } from "@/lib/logo-manifest";

// Dark-tone (or dark-on-transparent) logos — get a WHITE chip with a
// hairline shadow so they pop on both light and dark page backgrounds.
const NEEDS_LIGHT_CHIP = new Set([
  // Dfns' symbol is dark navy (bench 310, 2026-10-29).
  "dfns",
  // Embedded wallet vendors (bench 309): near-black marks that vanish on a
  // dark page without a chip behind them (2026-10-29).
  "privy",
  "turnkey",
  "reown",
  // Perp venues: aevo.svg is a black disc carrying a white glyph, so on a
  // dark page the disc disappears and the glyph floats (2026-10-28).
  "aevo",
  "pyusd",
  // Ten-chain sweep 2026-10-07: these two ship only a monochrome mask,
  // which is invisible on a dark page without a chip behind it.
  "neox",
  "superseed",
  // RpcNode's mark is pure black on transparent (RPC benches, 2026-11-19).
  "rpcnode",
  // eigenwallet's lambda is two black strokes on transparent (privacy benches).
  "eigenwallet",
  // On-ramp marks (bench 262): dark monochrome brand assets.
  "moonpay",
  "meld",
  "mercuryo",
  "onramper",
  "aptos",
  "slash",
  "markets-mobile",
  "aapl",
  "pltr",
  "leorpc",
  "blinklabs",
  "mobula",
  "lighter",
  "stellar",
  "stellarexpert",
  "relay",
  "debridge",
  "tonapi",
  "1rpc",
  "lava",
  "tenderly",
  "merkle",
  "moralis",
  "nodies",
  "zerion",
  // Bench 284. OpenAI's and Anthropic's marks are single black paths on
  // transparent, so they vanish on a dark page. The Gemini sparkle carries its
  // own gradient and the Grok mark its own dark tile, so neither is listed.
  // The agent slugs are listed alongside the lab slugs because this lookup
  // runs on the slug the caller passes, before the logo manifest aliases it.
  "openai",
  "anthropic",
  "gpt-52-chart",
  "gpt-52-vision",
  "opus-45-chart",
  "sonnet-45-vision",
  // Route (bench 002, 219). A single black lowercase "r" on transparent,
  // same shape of problem as the two above.
  "route",
]);

// White-on-transparent logos — invisible on a white chip. They get a
// near-black chip so the white artwork pops. Verified via SVG fill audit
// (fill="white" present in the brand mark).
const NEEDS_DARK_CHIP = new Set([
  // Ramp Network sign: off-white R on transparent.
  "ramp",
  "jito",
  "astralane",
  "sky",
  "dydx",
  // Validation Cloud's mark is a silver stadium on transparent.
  "validationcloud",
]);

/** Which background a mark needs behind it, keyed on the slug whose FILE is
 *  actually rendered.
 *
 *  An alias inherits the file, so it has to inherit the treatment: keying
 *  on the raw slug left "lighter-rh" rendering lighter.svg, a near-black
 *  mark on transparent, with nothing behind it and therefore invisible on a
 *  dark page. Five other aliases had the same gap.
 *
 *  Exported so the invariant can be asserted rather than eyeballed on a
 *  screenshot, which is how this one was found. */
export function chipTreatmentFor(slug: string): "light" | "dark" | "none" {
  const resolved = resolveLogoSlug(slug);
  if (NEEDS_DARK_CHIP.has(resolved)) return "dark";
  if (NEEDS_LIGHT_CHIP.has(resolved)) return "light";
  return "none";
}

const CHIP_FILL = { light: "#ffffff", dark: "#0f172a", none: null } as const;

export function chipFill(slug: string): string | null {
  return CHIP_FILL[chipTreatmentFor(slug)];
}
