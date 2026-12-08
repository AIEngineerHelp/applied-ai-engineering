// The merge gate: a decision given up front must not merge a pull request with red gates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flagDecision } from "../lib/human-gate.ts";

const flags = (...f: string[]) => new Set(f);
const green = { gatesGreen: true, openFindings: 0, needsHuman: [] };
const red = { gatesGreen: false, openFindings: 2, needsHuman: [] };
const rotation = { gatesGreen: false, openFindings: 0, needsHuman: ["LOYALTY_API_KEY is still in pushed history"] };

test("--approve-merge merges only when every gate is green", () => {
  assert.equal(flagDecision("merge", green, flags("--approve-merge")).decision?.approved, true);
  const r = flagDecision("merge", red, flags("--approve-merge"));
  assert.equal(r.decision, null, "red gates fall through to a person (terminal or web app)");
  assert.match(r.warn!, /not applied because the gates are red/);
});

test("--approve-merge-even-if-red is an explicit, recorded override", () => {
  const r = flagDecision("merge", red, flags("--approve-merge-even-if-red"));
  assert.equal(r.decision?.approved, true);
  assert.match(r.decision!.note!, /OVERRIDE/);
});

test("--confirm-rotated resolves only a pending key rotation, not other red gates", () => {
  assert.equal(flagDecision("merge", rotation, flags("--approve-merge")).decision, null);
  assert.match(flagDecision("merge", rotation, flags("--approve-merge")).warn!, /--confirm-rotated/);
  const ok = flagDecision("merge", rotation, flags("--approve-merge", "--confirm-rotated"));
  assert.equal(ok.decision?.approved, true);
  assert.match(ok.decision!.note!, /rotated/);
  assert.equal(flagDecision("merge", red, flags("--approve-merge", "--confirm-rotated")).decision, null);
});

test("rejections and the spec gate behave as before", () => {
  assert.equal(flagDecision("merge", green, flags("--reject-merge", "--approve-merge")).decision?.approved, false);
  assert.equal(flagDecision("spec", {}, flags("--approve-spec")).decision?.approved, true);
  assert.equal(flagDecision("spec", {}, flags()).decision, null);
});
