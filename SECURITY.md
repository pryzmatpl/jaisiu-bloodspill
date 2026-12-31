# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| `0.2.x` | Yes |

bloodspill is pre-1.0. The `0.2.x` line receives security fixes. There is no
long-term-support branch yet.

## Reporting a vulnerability

**Do not open a public issue, and do not post the details in a discussion.**

Use the repository's private security-advisory channel ("Report a
vulnerability" on the repository's Security tab). If that channel is not
available, open a public issue that contains **only** a one-line summary and a
request for a private contact channel — no technical detail.

Please include:

- the affected version,
- what an attacker can achieve,
- the steps to reproduce,
- any known workaround.

We aim to acknowledge a report within 72 hours and to publish a fix or a
mitigation plan within 14 days. We will credit the reporter in the release
notes unless you prefer otherwise.

## What counts as a security issue

- The router reading outside the problem file it was given (a path traversal
  through a crafted problem name, for example).
- A crafted problem JSON that traps the router with a memory-safety fault
  rather than an exit code.
- A verifier (`harness/verify*.mjs`) accepting a route that violates its
  stated invariants.
- A credential or a private file path appearing in a produced artefact.

## Secret handling

bloodspill takes no credentials. It reads one problem JSON and writes one
result JSON; it has no network access, no environment-variable secrets, and
no configuration file. **Never** commit a PDK LEF, a customer DEF, a die, a
token, or a host path into the tree — they are not publishable and are out of
scope for the public package.
