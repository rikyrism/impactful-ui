import assert from "node:assert/strict";
import { test } from "node:test";
import { compareCode, scanText } from "../scripts/scan-leakage.ts";

test("ordinary words are not taken for names", () => {
  assert.deepEqual(scanText("motion, canvas and skills; polar(two, js) in a lumen", "text"), []);
});

test("copied code is found, also with other names", () => {
  const folder = "src/core";
  const text = "export function iuiLerp(a: number, b: number, t: number): number {";
  assert.equal(compareCode([{ path: "copy.ts", text }], folder, 15, false).length, 1);
  assert.equal(compareCode([{ path: "copy.ts", text: text.replaceAll("iuiLerp", "blend").replaceAll("a:", "from:") }], folder, 15, false).length, 0);
  assert.equal(compareCode([{ path: "copy.ts", text: text.replaceAll("iuiLerp", "blend").replaceAll("a:", "from:") }], folder, 15, true).length, 1);
});
