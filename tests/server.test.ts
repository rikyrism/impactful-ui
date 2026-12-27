import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import * as iui from "../src/index.ts";
import * as react from "../src/react/index.ts";

test("everything loads without a browser and under its own name", () => {
  assert.equal("window" in globalThis || "document" in globalThis, false);
  for (const name of Object.keys(iui)) assert.match(name, /^(?:iui|Iui|IUI_)/);
  for (const name of Object.keys(react)) assert.match(name, /^(?:useIui|Iui)/);
  assert.equal(iui.iuiMotionGuard.isReduced, false);
  assert.equal(iui.iuiHasDom(), false);
});

test("what needs a browser says so instead of failing strangely", () => {
  const stage = new iui.IuiStage({ width: 10, height: 10 });
  assert.throws(() => stage.mount({} as HTMLElement), { code: "unsupported" });
  assert.throws(() => iui.iuiScrollLink(), { code: "unsupported" });
  assert.match(stage.toSvg(), /^<svg/);
  assert.equal(stage.toPixels().data.length, 400);
});

test("components render on a server with their first state", () => {
  function Demo() {
    const x = react.useIuiSpring(5);
    const { ref } = react.useIuiTimeline<HTMLElement>(() => assert.fail("effects must not run on a server"));
    const presence = react.useIuiPresence(false, () => {});
    return h("section", { ref }, h("div", react.useIuiStyle<HTMLDivElement>(x, (value) => ({ width: value }))), h("b", null, react.useIuiValue(x)), String(react.useIuiReducedMotion()), String(presence.isMounted), h(react.IuiStage, { width: 20, height: 10, setup: () => assert.fail("no setup on a server") }));
  }
  const html = renderToString(h(Demo));
  assert.match(html, /width:5px/);
  assert.match(html, /<b>5<\/b>/);
  assert.match(html, /aspect-ratio:20 \/ 10/);
});
