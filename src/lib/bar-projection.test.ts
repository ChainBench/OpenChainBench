import { describe, expect, test } from "bun:test";
import { barProjection } from "./bar-projection";

describe("barProjection", () => {
	test("close values stay linear", () => {
		const scale = barProjection([100, 50, 10]);
		expect(scale.log).toBe(false);
		expect(scale.project(50)).toBe(0.5);
	});

	test("a dominant value switches to log", () => {
		const scale = barProjection([9_000_000, 600_000, 300_000, 20_000]);
		expect(scale.log).toBe(true);
		expect(scale.project(9_000_000)).toBe(1);
		expect(scale.project(20_000)).toBeGreaterThan(0.1);
		expect(scale.project(600_000)).toBeGreaterThan(scale.project(300_000));
	});

	test("zero and negative values draw no bar", () => {
		const scale = barProjection([1_000_000, 10, 0]);
		expect(scale.project(0)).toBe(0);
		expect(scale.project(-5)).toBe(0);
	});
});
