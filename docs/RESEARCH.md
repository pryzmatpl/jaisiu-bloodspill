# Blood — what it is, what it is not (as of 2026-12-28)

**Blood** is a systems programming language from **Anomaly** (the company behind
OpenCode), announced 2026-12-22 by Kit Langton. Site: blood-lang.org, repo:
github.com/anomalyco/blood, MIT. This package was built against **blood
0.0.26** (released 2026-12-28 19:13 UTC), a pre-alpha cross-platform release.

## The pitch

| Claim | What it means here |
|---|---|
| **No GC, no lifetime syntax** | Ownership is checked at compile time. Params are read borrows; `mut x`/`move x` at the call site; linear types for resources. No `'a` annotations. |
| **Typed effects** | `fn f() -> T needs { S } fails { E }`. `provide { ... }` swaps an effect's implementation — tests replace `std.sys.Fs` with an in-memory `MemFs`. |
| **Built-in verification** | Property tests with shrinking (`verify.property`), finite model checking (`verify.spec`), refinement types (`type Percent = u64 where self <= 100`). |
| **Fast incremental builds** | Store-backed compiler; reuses type checks for callers; `blood test` runs the tests a file reaches. |
| **Native UI + GPU UI** | `pkg/ui`, `pkg/tui` (not used here). |
| **Pre-alpha** | Crypto/TLS unaudited; syntax changed across 0.0.24 → 0.0.26 (`let mut` removed → `let`). |

## What we actually used (and what it cost)

* **Toolchain**: the release tarball is 144 MB (`blood`, `blood-dev`, a prebuilt
  `std-store`). The compiler has no runtime dependency beyond the binary.
* **Native build needs Clang 16+** (opaque `ptr` + `memory(...)` LLVM IR).
  Debian 12's stock `clang` is 14 and **refuses** — Blood says so with a clear
  hint. We used `clang-19` from apt.llvm.org in a Debian bookworm container on
  the host, because the gateway container has no compiler and no root.
  **Syntax-only work does not need Clang**: `blood check` and
  `blood test --engine vm` run pure-VM and passed in this container.
* **The binary is native and portable**: a 318 KB static-ish ELF built once,
  run anywhere, no runtime. Build wall time for this package ~6 s at -O3.

## Language notes that mattered in practice

* **No `impl` blocks for inherent methods.** Methods are free functions:
  `pub fn Board.new(...) -> Board { ... }`, called as `b.push(...)` /
  `Board.new(...)`. `impl` is only for traits.
* **Local `let` is mutable**; the words `mut`/`move` belong at **call sites**.
  `let mut x` is a load error by 0.0.26.
* **Errors**: a call can fail (`?`), default (`??`), or be handled with
  `catch`. A function that returns a value without a `fails` row cannot use `?`
  on a failing call.
* **No `import`**; write the full dotted path (`bloodspill.model.Term`).
* **Derives**: `@derive(Copy, Eq, std.Json)`; a struct carrying a `Vec<T>` is
  not `Copy`, so use it by move/clone. `@derive(std.Json)` requires every field
  type to be `Json` too.
* **Vec/Map/Set**: `Vec<T>` is a growable owner; `Map<K,V>` needs `Eq+Hash` on
  the key. `v[x]` traps on out-of-bounds — bounds checks are real (we hit one,
  index 3699 vs len 3610, and fixed it by checking the terminal cell first).
* **Loops**: `loop (i: u64 = 0) { ... continue(i + 1) }` is the stateful
  form; `break value` yields the loop value. `for x in 0..n` is the simple one.
* **String building**: no `+` on `str`; use `s.push(t)` or interpolate
  `"$x"` / `"${x}"`.
* **Integer conversions**: `x.to_u64()`, no `as`; and calling `.to_u64()` on a
  value that is already `u64` is a compile error.

## Verdict so far

Blood is a **real, usable systems language** for this kind of workload: flat
arrays, integer search, tight loops. It compiled a 600-line router with no
runtime and gave a **binary that matches the TypeScript router to within
rounding on 9 of 12 problems and routes more nets on the bound** — while
being ~20–40× faster on the same machine. See `docs/FINDINGS.md` for the
numbers and the honesty notes (the two implementations differ slightly in
history-bump weighting and in what a "bend" is).
