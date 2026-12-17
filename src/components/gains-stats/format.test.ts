import { describe, expect, test } from "bun:test";
import { formatGains, tickFormatter } from "./format";

describe("formatGains", () => {
	test.each([
		[999_600, "usd", "$1.00M"],
		[999.6, "count", "1K"],
		[9_999_000, "usd", "$10.0M"],
		[99_999_999, "usd", "$100M"],
		[29_840_000_000, "usd", "$29.84B"],
		[2_456, "count", "2.5K"],
		[12_345, "gns", "12K"],
		[-5_000_000, "gns", "−5.00M"],
	] as const)("%p %s → %s", (v, unit, text) => {
		expect(formatGains(v, unit)).toBe(text);
	});
});

describe("tickFormatter", () => {
	test("labels a narrow supply range apart", () => {
		const ticks = [23_600_000, 23_625_000, 23_650_000, 23_675_000];
		expect(ticks.map(tickFormatter(ticks, "gns"))).toEqual([
			"23.600M",
			"23.625M",
			"23.650M",
			"23.675M",
		]);
	});

	test("one precision per axis", () => {
		const ticks = [0, 2_500_000, 5_000_000, 7_500_000, 10_000_000];
		expect(ticks.map(tickFormatter(ticks, "usd"))).toEqual([
			"0",
			"$2.5M",
			"$5.0M",
			"$7.5M",
			"$10.0M",
		]);
	});
});
