# Contributing

Thanks for helping with bloodspill.

## Getting set up

You need:

- **Blood** 0.0.26 — <https://blood-lang.org>
- **Clang** 16+ — Blood's native build links with it
- **Node** ≥ 22.12 — for the harness scripts

```bash
blood check                       # typecheck & ownership
blood test --engine vm            # the 18 Blood tests, no Clang needed
scripts/build-bloodspill.sh       # the native binary (optional)
```

`blood check` and `blood test --engine vm` are the fast feedback loop. The
`--engine vm` tests run the Blood tests without a linker.

## House rules

- **No binaries in a source tree.** `bloodspill`, `bloodspill.*`, `*.o`,
  `*.exp` are build artefacts. `scripts/build-bloodspill.sh` produces them and
  `.gitignore` keeps them out.
- **One coherent change per commit.** A source change and its test belong
  together.
- **The honesty gates are not negotiable.** In code, tests and docs:
  - track legality is **not** foundry DRC — no "DRC-clean", no "tapeout-ready";
  - a decimated route that misses pins is **not** routed — `verify-pin-reach`
    is the invariant;
  - block fabric is **not** a cell-level die;
  - place / CTS / finish / signoff stay OpenROAD;
  - BUSL-1.1 is **not** OSI open source until the owner decides.
- **No private fixtures.** A test must not need a PDK LEF, a customer DEF, a
  die, or a credential. The verifiers and `verify-schema.mjs` run on one JSON
  file and a string.
- **Schema versions.** New JSON output must carry the `bloodspill.<artefact>/vN`
  `schema_version`, and the matching string goes in `harness/verify-schema.mjs`
  and `docs/SCHEMA.md`.

## Add a test

- A Blood test lives in `src/*_tests.blood`, `test "<name>" { ... }`, and runs
  under `blood test --engine vm`.
- A JS test lives next to its harness script as `*.test.mjs` (or, in the
  monorepo, `scripts/*.test.ts`) and runs under the repository's test runner.

## Comments and SPDX

The package's licence is BUSL-1.1 (`LICENSE.md`), so there is no SPDX
`Apache-2.0`/`MIT` header to add. Keep the file-level comment explaining
*why* the code exists, as the existing sources do.

## Pull requests

- Keep the diff tight.
- Say what you measured and how to reproduce it.
- Run `blood check` and `blood test --engine vm` before you open the PR.
- If the change touches a schema, say which schema version moved and why.
