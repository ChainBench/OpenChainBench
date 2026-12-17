import { brandColor } from "@/lib/brand";

const UNBRANDED_CHAIN_COLORS: Record<string, string> = {
	megaeth: "#db2777",
	apechain: "#64748b",
};

export const CHAIN_COLORS: Record<string, string> = Object.fromEntries(
	["arbitrum", "polygon", "base", "megaeth", "apechain"].map((slug) => [
		slug,
		brandColor(slug) ?? UNBRANDED_CHAIN_COLORS[slug],
	]),
);

export const SERIES_COLORS = [
	"#2563eb",
	"#f59e0b",
	"#7c3aed",
	"#0d9488",
	"#94a3b8",
];

export const FEE_COLORS: Record<string, string> = {
	vault: "#2563eb",
	staker: "#0d9488",
	gov: "#7c3aed",
	referral: "#f59e0b",
	trigger: "#db2777",
	holding: "#94a3b8",
};

export const LONG_COLOR = "#047857";
export const SHORT_COLOR = "#b91c1c";
export const NEW_COLOR = "#ea580c";
export const RETURNING_COLOR = "#94a3b8";
export const INK_COLOR = "#64748b";

export const MINT_COLORS: Record<string, string> = {
	vault: "#2563eb",
	rewards: "#0d9488",
	other: "#cbd5e1",
};

export const BURN_COLORS: Record<string, string> = {
	buyback: "#ea580c",
	vault: "#7c3aed",
	other: "#94a3b8",
};
