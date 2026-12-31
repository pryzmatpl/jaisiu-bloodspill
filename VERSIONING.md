# Versioning

`package.blood → version` is the **single source of truth** for the package
version. `CHANGELOG.md` and `bloodspill --version` mirror it; neither may
disagree with it.

## Scheme

[Semantic Versioning 2.0.0](https://semver.org/): `MAJOR.MINOR.PATCH`, no
pre-release suffix in a released line.

| component | bumped when |
|---|---|
| `MAJOR` | the problem JSON schema changes incompatibly, the result JSON schema changes incompatibly, or a CLI flag / exit code changes incompatibly |
| `MINOR` | a backward-compatible feature: a new optional problem field, a new CLI flag, a new verifier |
| `PATCH` | a bug fix that changes no schema and no flag |

### Below 1.0

`0.x` is **not** covered by SemVer's stability promise. Every `0.MINOR` bump
is a breaking-change window, and `CHANGELOG.md` must say so in the entry.

### Support

The latest `0.MINOR` line receives fixes. There is no long-term-support
branch below `1.0`.

## Schema versions are a separate axis

Every JSON document carries a `schema_version` string of the form
`bloodspill.<artefact>/vN`:

| contract | schema string |
|---|---|
| problem (input) | `bloodspill.problem/v1` |
| result (output) | `bloodspill.result/v1` |
| uniform-grid verification | `bloodspill.verify-grid/v1` |
| track verification | `bloodspill.verify-track/v1` |
| pin-reach verification | `bloodspill.verify-pin-reach/v1` |
| DEF-route summary | `bloodspill.route-summary/v1` |
| bench / real-die report | `bloodspill.bench/v1` |

The schema string carries its own major: `bloodspill.problem/v1` stays `v1`
while the package moves from `0.2.0` to `0.3.0`. A schema major bump forces
a package `MAJOR` bump (once the package is `1.0+`).

The validator needs one JSON file and one expected string — no DEF, no LEF,
no die:

```bash
node harness/verify-schema.mjs result.json bloodspill.result/v1
node harness/verify-schema.mjs --list
```
