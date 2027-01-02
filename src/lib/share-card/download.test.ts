import {
  type Mock,
  afterEach,
  beforeEach,
  expect,
  spyOn,
  test,
} from "bun:test";
import { quietConsole } from "@/test/quiet-console";
import { fetchCard } from "./download";

quietConsole();
let network: Mock<typeof fetch>;
beforeEach(() => {
  network = spyOn(globalThis, "fetch");
});
afterEach(() => network.mockRestore());

test("a card that was made is handed over as an image", async () => {
  network.mockResolvedValue(new Response("png"));
  const card = await fetchCard("/card");
  expect("blob" in card && (await card.blob.text())).toBe("png");
});

test.each([
  [
    "a failed render",
    new Response("render_error", { status: 500 }),
    /another layout/,
  ],
  [
    "a rate limit",
    new Response("slow down", { status: 429 }),
    /wait a minute/i,
  ],
  ["a lost connection", new TypeError("offline"), /connection/],
])(
  "%s is a problem with a next step, not an image",
  async (_, answer, step) => {
    if (answer instanceof Error) network.mockRejectedValue(answer);
    else network.mockResolvedValue(answer);
    const card = await fetchCard("/card");
    expect(card).toEqual({ problem: expect.stringMatching(step) });
  },
);
