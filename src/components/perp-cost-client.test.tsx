import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCostModel } from "@/lib/perp-cost-model";
import { CrossoverNote, PerpCostClient } from "./perp-cost-client";

const firstTable = (html: string) =>
  (html.match(/<table[\s\S]*?<\/table>/)?.[0] ?? "").replace(/<[^>]+>/g, " ");
const leverageButtons = (html: string) =>
  [...html.matchAll(/aria-pressed="(?:true|false)"[^>]*>(\d+)x</g)].map((m) => m[1]);
const numberInputs = (html: string) => html.match(/type="number"/g)?.length ?? 0;
const ORDER_BOOKS = ["Lighter", "Hyperliquid", "dYdX", "GMX", "Paradex", "edgeX", "Extended"];

describe("PerpCostClient high-leverage set", () => {
  const html = renderToStaticMarkup(
    <PerpCostClient venueSet="highLeverage" leverages={[500, 1000]} />,
  );
  const costTable = firstTable(html);

  test("lists the 500x and 1000x products only", () => {
    for (const name of [
      "Gains",
      "Papertrade",
      "Shield, 10% of the gain",
      "Shield, flat fee",
      "moon.com",
    ]) {
      expect(costTable).toContain(name);
    }
    for (const name of [...ORDER_BOOKS, "Nova"]) {
      expect(costTable).not.toContain(name);
    }
    expect(html).not.toContain("GMX");
  });

  test("ranks every open venue, moon.com included", () => {
    const table = html.match(/<table[\s\S]*?<\/table>/)?.[0] ?? "";
    const rows = [...table.matchAll(/<tr[^>]*><td[^>]*>(.*?)<\/td>([\s\S]*?)<\/tr>/g)];
    const open = rows.filter((m) => m[1] !== "n/a");
    expect(open.map((m) => m[1])).toEqual(open.map((_, i) => String(i + 1)));
    expect(open.some((m) => m[2].includes("moon.com"))).toBe(true);
  });

  test("says what moon.com takes from a win", () => {
    expect(costTable).toContain("to open, then 15% to 75% of the gain");
  });

  test("links moon.com to its site with our utm_source", () => {
    const tagged = encodeURIComponent("https://moon.com/?utm_source=openchainbench");
    expect(html).toContain(`href="/go?to=${tagged}"`);
  });

  test("offers 500x and 1000x as the only leverages", () => {
    expect(leverageButtons(html)).toEqual(["500", "1000"]);
    expect(numberInputs(html)).toBe(1);
  });

  test("starts at the first leverage offered", () => {
    expect(html).toMatch(/aria-pressed="true"[^>]*>500x</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>1000x</);
  });

  test("the verdict and the table agree to the cent", () => {
    const text = html.replace(/<[^>]+>/g, " ");
    expect(text).toMatch(/It takes\s+\$190\.09/);
    expect(text).toMatch(/You keep\s+\$809\.91/);
    expect(costTable).toContain("$100.00 open + $100.00 close");
    expect(costTable).toContain("$809.91");
  });
});

describe("PerpCostClient liquidation threshold", () => {
  const rowsAt = (leverage: number, venueSet?: "highLeverage") => {
    const html = renderToStaticMarkup(
      <PerpCostClient venueSet={venueSet} leverages={[leverage]} />,
    );
    return [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((table) =>
      table[0].split("<tr").map((row) => row.replace(/<[^>]+>/g, " ")),
    );
  };

  test.each([
    [500, { degen: 80, "flat fee": 70, "charges on the gain": 76.2, "1% to open": 100 }],
    [1000, { degen: 80, "flat fee": 65, "charges on the gain": 52.4, "1% to open": 100 }],
  ])("at %ix is the share of the margin lost", (leverage, expected) => {
    const [costs] = rowsAt(leverage, "highLeverage");
    for (const [product, share] of Object.entries(expected)) {
      const row = costs.find((r) => r.includes(product));
      expect(row).toMatch(new RegExp(`of price\\s+at\\s+${share}%\\s+margin loss`));
      expect(row?.includes("fees included")).toBe(product === "degen");
    }
  });

  test("adds up to the whole margin with the share left", () => {
    const [costs, outcomes] = rowsAt(10);
    const hyperliquid = (rows: string[]) => rows.find((r) => r.includes("Hyperliquid"));
    expect(hyperliquid(costs)).toMatch(/at\s+87\.5%\s+margin loss/);
    expect(hyperliquid(outcomes)).toMatch(/12\.5%\s+of your margin/);
  });
});

describe("PerpCostClient without a set", () => {
  const html = renderToStaticMarkup(<PerpCostClient />);

  test("keeps every venue and the free leverage field", () => {
    expect(firstTable(html)).toContain("Lighter");
    expect(leverageButtons(html)).toEqual(["1", "10", "25", "40", "50", "100", "200", "500", "1000"]);
    expect(numberInputs(html)).toBe(2);
  });
});

const noteFor = (margin: number) =>
  renderToStaticMarkup(
    <CrossoverNote model={computeCostModel({ side: "long", margin, leverage: 1000, market: "BTC", move: 0.002 })} />,
  ).replace(/<[^>]+>/g, "");

describe("CrossoverNote", () => {
  test("names Papertrade's position cap when the trade is over it", () => {
    expect(noteFor(50_000)).toBe(
      "Papertrade is not open for this trade: it takes positions up to $10,000,000, so there is no crossover to show.",
    );
  });

  test("states the crossover while Papertrade is open", () => {
    expect(noteFor(1000)).toStartWith("Against ");
  });
});
