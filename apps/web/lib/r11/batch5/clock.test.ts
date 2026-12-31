// @vitest-environment node
import { expect, it } from "vitest";
import { mergeCrdtStateVectors } from "./domain";

it("converges in both orders with replica IDs that overlap object properties", () => {
  const first = { alice: 4, bob: 2 };
  const second = Object.fromEntries([["bob", 1], ["constructor", 3], ["toString", 9], ["__proto__", 5]]);
  const forward = mergeCrdtStateVectors(first, second);
  const reverse = mergeCrdtStateVectors(second, first);
  expect(forward).toEqual(reverse);
  expect(forward.mergedClock).toEqual({ ...second, ...first });
  expect(mergeCrdtStateVectors(forward.mergedClock, second)).toEqual(forward);
  expect(JSON.parse(JSON.stringify(forward.mergedClock))).toEqual({ ...second, ...first });
});
