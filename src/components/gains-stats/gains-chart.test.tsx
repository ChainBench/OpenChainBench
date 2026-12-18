import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { GainsChart } from "./gains-chart";

const DAYS = ["2026-12-14", "2026-12-15"];
const FEES = [
	{ label: "Vaults", color: "#00f", values: [1_000, 2_100] },
	{ label: "Governance", color: "#80f", values: [5_000, 12_000] },
	{ label: "Holding fees", color: "#888", values: [400, 900] },
];

function valueText(kind: "stack" | "lines"): string {
	const html = renderToStaticMarkup(
		<GainsChart
			label="Fees"
			days={DAYS}
			series={FEES}
			kind={kind}
			unit="usd"
		/>,
	);
	return html.match(/aria-valuetext="([^"]*)"/)?.[1] ?? "";
}

test("a stacked day reads its total", () => {
	expect(valueText("stack")).toEndWith("Holding fees $900, Total $15K");
});

test("a line chart has no total", () => {
	expect(valueText("lines")).not.toContain("Total");
});
