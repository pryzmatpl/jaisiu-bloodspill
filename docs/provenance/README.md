# Recovery of the nested Bloodspill history (D-1a)

**Date:** 2026-12-31
**Ticket:** JAISIU-5384 (follow-up)
**Gate:** `scripts/check-bloodspill-audit.mjs`, invariant **P-1**

## What was missing

The nested repository `packages/bloodspill/.git` had two commits:

| ref | sha | subject |
|---|---|---|
| `refs/heads/develop` | `c5b3b341d6334b23c87dea60dddbd470313d6fbb` | "Main" |
| `refs/remotes/origin/develop` | `c90be7896ee4e552a10217fb4612510165023ec4` | "Initial commit" |

The nested `.git` directory is **not tracked by the outer repository** — git
never tracks a nested repository's `.git`, it is not part of the tree. So no
clone of the outer repository can ever carry it.

Measured 2026-12-31, this host:

```
packages/bloodspill/.git                        ABSENT
git cat-file -e c5b3b341^{commit}               not a valid object name
git ls-remote https://github.com/pryzmatpl/jaisiu-bloodspill.git
  c90be7896ee4e552a10217fb4612510165023ec4  HEAD
  c90be7896ee4e552a10217fb4612510165023ec4  refs/heads/develop
```

The public remote carries **only** `c90be789…`. The commit the gate looks
for — `c5b3b34…` — was in neither the outer history nor the public remote.
Before this recovery the nested history was **not recoverable from this
tree**, and D-1a's precondition ("a verified bundle of the nested
repository is written durably") had never been met.

## How it was recovered — a SHA match, not a guess

The audit record (JAISIU-5374, unit `7606a6e3`) had already measured the
relationship between the nested tree and the outer tree:

> nested `c5b3b34` tree is **36 paths, identical blob SHAs**, except the two
> `scripts/*.sh` are `100755` nested vs `100644` outer

That measurement is the whole recovery. The nested commit object is fully
determined by: its tree, its parent, its author/committer identity and
timestamp, and its message. All of those are recoverable from the outer
repository's own content, so the commit object can be **re-created** and its
SHA **compared**:

```
$ git read-tree f87cd094a:packages/bloodspill          # 36 paths, outer blobs
$ git update-index --chmod=+x scripts/build-bloodspill.sh \
                               scripts/run-real-die-matrix.sh
$ TREE=$(git write-tree)
$ GIT_AUTHOR_NAME='Developer' GIT_AUTHOR_EMAIL='developer@openclaw.ai' \
  GIT_AUTHOR_DATE='1798553801 +0000' \
  GIT_COMMITTER_NAME='Developer' GIT_COMMITTER_EMAIL='developer@openclaw.ai' \
  GIT_COMMITTER_DATE='1798553801 +0000' \
  git commit-tree "$TREE" -p c90be7896ee4e552a10217fb4612510165023ec4 -m 'Main'
ed3ef1298943f8b8fd0e12cb028d95a8ba99fbe5        # the tree
c5b3b341d6334b23c87dea60dddbd470313d6fbb        # the commit
```

**The re-created commit's SHA is byte-identical to the SHA the audit
measured on 2026-12-30.** A SHA is a hash over the commit's entire content,
so an exact match is cryptographic proof that the reconstruction *is* the
original commit object — not merely a commit with similar content.

## The bundle in this directory

`jaisiu-bloodspill-nested.bundle` (64 KB) is the verified, self-contained
bundle of the recovered nested history:

```
$ git bundle verify jaisiu-bloodspill-nested.bundle
The bundle contains these 2 refs:
c5b3b341d6334b23c87dea60dddbd470313d6fbb refs/heads/develop
c90be7896ee4e552a10217fb4612510165023ec4 refs/remotes/origin/develop
The bundle records a complete history.
```

It was built from a repository with **no alternates** and passes
`git fsck` clean, so every object it needs is inside it:

```
$ git fsck --no-progress
(no output)
$ git ls-tree -r c5b3b341 | wc -l
36
```

### Contents

36 paths — the nested package's source, docs and measurement records:

```
.gitattributes  .gitignore  AGENTS.md  LICENSE.md  README.md
docs/FINDINGS.md  docs/REAL-DIES.md  docs/RESEARCH.md  docs/TRACK-ROUTING.md
docs/real-dies/*.json        (7 measurement records)
harness/*.mjs                (5 harness scripts)
package.blood
scripts/*.mjs  scripts/*.sh
src/*.blood                   (7 Blood sources)
```

Scanned for credential patterns before committing — **none**:

```
$ git grep -I -E '(ghp_|gho_|github_pat_|AKIA|BEGIN [A-Z ]*PRIVATE KEY|password\s*=|api[_-]?key\s*=)' c5b3b341
(no matches)
```

The build artefact `bloodspill.new` is **absent** from the recovered tree
(0 paths), consistent with the audit's P-3 invariant.

## What this does NOT decide

D-1 (**"may the nested `.git` be deleted?"**) and D-2 (BUSL-1.1 relicensing)
are the operator's decisions. This note and this bundle only establish the
*precondition* D-1a names: the nested history is now written down durably
and verifiably, so the decision can be taken against a recoverable copy
instead of against a claim.

The gate's P-1 invariant now treats a **verified** bundle of the nested
commit as satisfying the invariant, and says so in a note rather than in
silence. The bundle is **verified by content** — the gate reads the
bundle's own heads with `git bundle list-heads` and requires the nested
commit to be among them. A file merely *named* `.bundle` does not satisfy
it, and neither does a bundle of some other history.
