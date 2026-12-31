# Changelog

All notable changes to bloodspill are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package
follows [Semantic Versioning](https://semver.org/).

`0.x` is not covered by SemVer's stability promise: each `0.MINOR` bump is a
breaking-change window (see `VERSIONING.md`).

## [0.2.0] — unreleased

The first release line of the standalone project. **Release is blocked until
the licence decision lands** (see `LICENSE.md` and `SECURITY.md`).

### Added

- `bloodspill --help` / `-h` and `bloodspill --version` / `-v`.
- `schema_version` on every JSON contract (`bloodspill.problem/v1`,
  `bloodspill.result/v1`, `bloodspill.verify-grid/v1`,
  `bloodspill.verify-track/v1`, `bloodspill.verify-pin-reach/v1`,
  `bloodspill.route-summary/v1`).
- `harness/verify-schema.mjs` — validates a JSON file's `schema_version`
  against an expected string, with no private fixture.
- `VERSIONING.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  `SECURITY.md`, `THIRD-PARTY-NOTICES.md`, `docs/SCHEMA.md`,
  `docs/ARCHITECTURE.md`.
- Deterministic CLI exit codes: `0` ran, `1` internal failure, `2` usage
  error, `3` input error.
- The package version is `0.2.0` (the `0.1.0` placeholder was never
  released).

### Changed

- `README.md` rewritten for a standalone reader: install, quickstart, track
  mode, DEF workflow, verification, honest limitations, licence status.
- The CLI no longer advertises a `route` subcommand it does not implement:
  the invocation is `bloodspill <problem.json>`.

### Fixed

- `--help` / `--version` used to be opened as a file path and fail with
  `blood spill failure: std.sys.IoError`; they now print and exit `0`.
- A missing or malformed problem file is an input error (exit `3`) with a
  readable message, not an unhandled `IoError`.
- `harness/verify-track.mjs` printed a net that was in the result but not in
  the problem and then exited `0`: its exit code read `summary.ok` alone, so
  a defect the verifier had already detected did not fail the gate. The exit
  code is now `summary.ok && problems.length === 0`, the same rule the grid
  verifier was given in `2e37741e0`.
- `harness/verify-track.mjs` did not check net coverage in the other
  direction: a result that omitted a problem net entirely verified as
  `"ok": true`. The summary now carries `unknownNets` (a net in the result
  that is not in the problem) and `missingNets` (a net of the problem that
  is absent from the result); either one is fatal.

### Not included

- The `result` JSON carries `schema_version` and the router is unchanged
  otherwise; no new routing features.
- The DEF → problem → DEF tooling lives in PhotonIP (`packages/photonip`),
  not in this standalone tree (see `README.md`).
