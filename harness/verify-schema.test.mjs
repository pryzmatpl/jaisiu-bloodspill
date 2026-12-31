/**
 * The schema-version validator's negative controls.
 *
 * Run with:  node --test packages/bloodspill/harness/verify-schema.test.mjs
 *
 * The validator needs ONE JSON file and ONE expected string — no DEF, no
 * LEF, no die. These tests pin its three outcomes: equal → 0, different →
 * 1, and no schema_version → 1.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSchema, checkSchemaFile, SCHEMAS } from "./verify-schema.mjs";

function tmp(name, doc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bloodspill-schema-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof doc === "string" ? doc : JSON.stringify(doc));
  return file;
}

test("a matching schema_version passes", () => {
  const f = tmp("result.json", { schema_version: SCHEMAS.result, routed: 1 });
  assert.deepEqual(checkSchemaFile(f, SCHEMAS.result), { ok: true, schema: SCHEMAS.result });
});

test("a different schema_version fails", () => {
  const f = tmp("result.json", { schema_version: "bloodspill.result/v0" });
  const r = checkSchemaFile(f, SCHEMAS.result);
  assert.equal(r.ok, false);
  assert.match(r.reason, /bloodspill\.result\/v0/);
});

test("a missing schema_version fails", () => {
  const f = tmp("result.json", { routed: 1 });
  const r = checkSchemaFile(f, SCHEMAS.result);
  assert.equal(r.ok, false);
  assert.match(r.reason, /no schema_version/);
});

test("a non-string schema_version fails", () => {
  const f = tmp("result.json", { schema_version: 1 });
  const r = checkSchemaFile(f, SCHEMAS.result);
  assert.equal(r.ok, false);
  assert.match(r.reason, /not a string/);
});

test("an unknown expected schema fails", () => {
  assert.match(checkSchema({ schema_version: "x" }, "bloodspill.nope/v1"), /unknown expected schema/);
});

test("a non-JSON file fails", () => {
  const f = tmp("result.json", "not json");
  const r = checkSchemaFile(f, SCHEMAS.result);
  assert.equal(r.ok, false);
  assert.match(r.reason, /not valid JSON/);
});

test("the schemas are the seven documented contracts", () => {
  assert.deepEqual(Object.keys(SCHEMAS).sort(), [
    "bench",
    "problem",
    "result",
    "route-summary",
    "verify-grid",
    "verify-pin-reach",
    "verify-track",
  ]);
});
