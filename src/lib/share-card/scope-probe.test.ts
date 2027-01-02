import {
  type Mock,
  afterEach,
  beforeEach,
  expect,
  spyOn,
  test,
} from "bun:test";
import { scopeHasNoData } from "./scope-probe";

let network: Mock<typeof fetch>;
beforeEach(() => {
  network = spyOn(globalThis, "fetch");
});
afterEach(() => network.mockRestore());

test.each([
  ["an unpublished scope", new Response(null, { status: 404 }), true],
  ["a scope without a ranked row", Response.json({ rankings: [] }), false],
  ["a rate limit", new Response(null, { status: 429 }), false],
  ["a server error", new Response(null, { status: 503 }), false],
  ["a lost connection", new TypeError("offline"), false],
])(
  "only a scope that is not published has no data: %s",
  async (_, answer, noData) => {
    if (answer instanceof Error) network.mockRejectedValue(answer);
    else network.mockResolvedValue(answer);
    const { signal } = new AbortController();
    expect(await scopeHasNoData("/api/stat/x", signal)).toBe(noData);
  },
);
