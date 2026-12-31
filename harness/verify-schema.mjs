#!/usr/bin/env node
/**
 * Schema-version validator for bloodspill JSON contracts.
 *
 * ## Why this exists
 *
 * Every JSON document bloodspill produces (or consumes) carries a
 * `schema_version` string, so a stale file cannot be silently accepted by a
 * reader that expects the current shape. This validator needs ONE JSON file
 * and ONE expected schema string — no DEF, no LEF, no die, no private
 * fixture — so it runs in CI and on a fresh clone.
 *
 * The schema strings are `bloodspill.<artefact>/vN`:
 *
 *   bloodspill.problem/v1          the routing problem (input)
 *   bloodspill.result/v1           the router's result (one JSON line)
 *   bloodspill.verify-grid/v1      harness/verify.mjs summary
 *   bloodspill.verify-track/v1     harness/verify-track.mjs summary
 *   bloodspill.verify-pin-reach/v1 harness/verify-pin-reach.mjs summary
 *   bloodspill.route-summary/v1    scripts/route-def-bloodspill.mjs summary
 *   bloodspill.bench/v1            bench / real-die report
 *
 * Usage:
 *   node harness/verify-schema.mjs <file.json> <expected-schema>
 *   node harness/verify-schema.mjs --list
 *
 * Exit codes:
 *   0  the file's schema_version equals the expected string
 *   1  the file is missing schema_version, or it is a different string
 *   2  usage error — bad arguments, or the file is not readable JSON
 */
import fs from "node:fs";

/** The schema strings this package knows about. */
export const SCHEMAS = {
  problem: "bloodspill.problem/v1",
  result: "bloodspill.result/v1",
  "verify-grid": "bloodspill.verify-grid/v1",
  "verify-track": "bloodspill.verify-track/v1",
  "verify-pin-reach": "bloodspill.verify-pin-reach/v1",
  "route-summary": "bloodspill.route-summary/v1",
  bench: "bloodspill.bench/v1",
};

const KNOWN = Object.values(SCHEMAS);

/**
 * Validate a parsed JSON document against an expected schema string.
 * Returns null on success, or a human-readable reason on failure.
 */
export function checkSchema(doc, expected) {
  if (!expected || !KNOWN.includes(expected)) {
    return `unknown expected schema: ${expected ?? "(none)"} — known: ${KNOWN.join(", ")}`;
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    return `the document is not a JSON object`;
  }
  const actual = doc.schema_version;
  if (actual === undefined) {
    return `the document has no schema_version (expected ${expected})`;
  }
  if (typeof actual !== "string") {
    return `schema_version is not a string (got ${JSON.stringify(actual)})`;
  }
  if (actual !== expected) {
    return `schema_version is ${actual}, expected ${expected}`;
  }
  return null;
}

/** Validate a file on disk. Returns {ok, reason?, schema?}. */
export function checkSchemaFile(file, expected) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    return { ok: false, reason: `cannot read ${file}: ${err?.message ?? err}` };
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    return { ok: false, reason: `not valid JSON: ${err?.message ?? err}` };
  }
  const reason = checkSchema(doc, expected);
  if (reason !== null) {
    return { ok: false, reason };
  }
  return { ok: true, schema: expected };
}

function main(argv) {
  const [file, expected] = argv.slice(2);
  if (file === "--list") {
    for (const [key, value] of Object.entries(SCHEMAS)) {
      console.log(`${key}: ${value}`);
    }
    return 0;
  }
  if (!file || !expected) {
    console.error("usage: verify-schema.mjs <file.json> <expected-schema>");
    console.error("       verify-schema.mjs --list");
    return 2;
  }
  const result = checkSchemaFile(file, expected);
  if (result.ok) {
    console.log(JSON.stringify({ ok: true, file, schema: result.schema }));
    return 0;
  }
  console.error(`verify-schema: ${result.reason}`);
  return 1;
}

if (process.argv[1] && process.argv[1].endsWith("verify-schema.mjs")) {
  process.exit(main(process.argv));
}
