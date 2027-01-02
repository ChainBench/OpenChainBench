import { CardLogo } from "./logo";
import { textWidth } from "./text";
import type { CardLook } from "./theme";

const LOGO_TO_FONT = 1.5;
const LOGO_GAP_TO_FONT = 0.5;
const NAME_SLACK = 1.12;

export function providerNameWidth(name: string, fontSize: number): number {
  return Math.ceil(
    textWidth(name, fontSize) * NAME_SLACK +
      fontSize * (LOGO_TO_FONT + LOGO_GAP_TO_FONT),
  );
}

export function ProviderName({
  slug,
  name,
  fontSize,
  width,
  look,
}: {
  slug: string;
  name: string;
  fontSize: number;
  width: number;
  look: CardLook;
}) {
  const { scaled } = look;
  const logo = Math.round(fontSize * LOGO_TO_FONT);
  const gap = Math.round(fontSize * LOGO_GAP_TO_FONT);
  return (
    <div
      style={scaled({
        display: "flex",
        flexShrink: 0,
        alignItems: "center",
        gap,
        width,
      })}
    >
      <CardLogo slug={slug} name={name} size={logo} look={look} />
      <div
        style={scaled({
          display: "block",
          fontSize,
          fontWeight: 600,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        })}
      >
        {name}
      </div>
    </div>
  );
}
