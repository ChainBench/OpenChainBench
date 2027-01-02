import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PreviewStatus } from "@/components/share-preview";

test.each([
  ["loading", /role="status".*Generating preview/],
  ["failed", /role="status".*could not be made.*switch to another\s+layout/],
  ["shown", /role="status"[^>]*><\/div>/],
] as const)("a preview that is %s is announced", (state, announced) => {
  expect(renderToStaticMarkup(<PreviewStatus state={state} />)).toMatch(
    announced,
  );
});
