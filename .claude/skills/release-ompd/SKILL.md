---
name: release-ompd
description: Use when releasing, versioning, tagging, packaging, signing, notarizing, or distributing the Oh My Pi Desktop GUI Tauri app (`omp-desktop`, `ompd`)
tags: [release, build, tauri, versioning, packaging]
---

# Release OMPD

## Overview

Release Oh My Pi Desktop GUI only from a reproducible, verified state. Prototype releases use an external selected `omp`; product sidecar releases are gated and need explicit approval.

## Inputs

| Parameter | Required | Default | Notes |
|---|---:|---|---|
| `version` | yes | - | Semver `X.Y.Z`; must be greater than current version. |
| `platforms` | no | `mac-arm` | Valid: `mac-arm`, `mac-intel`, `windows`, `current`. |
| `releaseKind` | no | `prototype` | `prototype` = external `omp`; `product` = bundled sidecar. |
| `skipBuild` | no | `false` | Dry release only. It may update version/changelog, but must not create a release tag because no artifact was built. |
| `pushBranch` | no | `false` | Never push branch unless Dr. Lin explicitly asks in this conversation. |
| `pushTags` | no | `false` | Never push tags unless Dr. Lin explicitly asks in this conversation. |

## Hard Gates

Stop and report blockers when any gate fails:

1. Required scaffold exists: `package.json`, `tsconfig.json`, `biome.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `scripts/build.sh`, `scripts/version.ts`, `scripts/check-rust.ts`, `CHANGELOG.md`.
2. Worktree is clean except release-generated edits: `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `CHANGELOG.md`, and lockfile changes caused by the version/build scripts. Do not tag artifacts built from uncommitted unrelated changes.
3. Version is valid semver and greater than current versions.
4. `releaseKind=product` has explicit Dr. Lin approval and passes bundled `omp --smoke-test` from inside the packaged app.
5. Tauri capabilities are minimal. Never copy Palangent broad `fs`/`shell`/`sql` permissions.
6. Protocol/reducer/security checks and app smoke test are not optional. Deadline pressure does not make them “slow tests.”
7. Commit, tag, branch push, and tag push are separate authorizations. None is implied by “release.”

## Command Reference

| Purpose | Command |
|---|---|
| Install | `bun install` |
| Rust preflight | `bun scripts/check-rust.ts` |
| Version sync | `bun scripts/version.ts {version}` — `{version}` is `X.Y.Z` passed as `argv[2]`; script writes to `package.json`, `tauri.conf.json`, `Cargo.toml` (see plan Task 12). |
| Frontend checks | `bun run check` |
| Tests | `bun test --parallel` |
| Frontend build | `bun run build` |
| Build app | `./scripts/build.sh {platform}` |
| Prototype app run | `bun run dev:app` |

If a command/file is not scaffolded, stop. Do not invent equivalent ad-hoc commands.

## Release Flow

### 1. Scope the release

Confirm:

- `version`
- `platforms`
- `releaseKind` (`prototype` unless Dr. Lin explicitly approves product sidecar)
- whether commit, tag, and push are each requested

Use defaults for omitted `platforms` and `releaseKind` only when `version` is explicit. Reject vague “ship it” requests that omit version or blur commit/tag/push authorization.

### 2. Preflight

Check repository and toolchain state:

```bash
git status --short
bun scripts/check-rust.ts
```

Also verify platform constraints:

- macOS signing/notarization requires valid Developer ID setup.
- Windows cross-build from macOS needs `x86_64-pc-windows-gnu`, `mingw-w64`, and `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER`; output is exe-only, not MSI/NSIS.
- Use rustup Rust, not Homebrew Rust, for cross-target work.

### 3. Sync version

Use the repo script only:

```bash
bun scripts/version.ts {version}
```

Verify version consistency in:

- `package.json`
- `src-tauri/tauri.conf.json`
- `src-tauri/Cargo.toml`

Run `bun install` to keep the lockfile consistent with the version-synced `package.json`. Lockfile changes are expected and belong in the release commit.

If `skipBuild=true`, stop after version/changelog verification. You may create a preparation commit only with explicit approval, but you must not create a release tag or call the result a shipped release.

### 4. Update CHANGELOG

Insert a top entry:
```markdown
## OMPD {version}

**发布日期**: YYYY-MM-DD (ISO 8601, e.g. 2026-07-03)

### 新功能

### Bug 修复

### 安全与稳定性

### 构建与发布
```

Use Chinese section headers (`新功能`, `Bug 修复`, `安全与稳定性`, `构建与发布`). The `## OMPD {version}` heading format is a custom convention for this repo, not Keep-a-Changelog `## [version]`; if a future automated changelog tool is adopted, reconcile the format then. Summarize user-visible changes. Exclude docs-only noise unless it affects release operation.


### 5. Verify before packaging

Run, in order:

```bash
bun run check
bun test --parallel
bun run build
```

Keep these checks for every real release:

- ACP protocol version negotiation.
- Reducer replay/idempotence.
- Permission freshness/stale controls.
- Security rendering of untrusted content.
- Rust transport/path-scope tests.

### 6. Build packages

For each selected platform:

```bash
./scripts/build.sh mac-arm
./scripts/build.sh mac-intel
./scripts/build.sh windows
./scripts/build.sh current
```

Do not bypass `scripts/build.sh`; it is the release source of truth.

If build or smoke test fails, the version-synced files (`package.json`, `tauri.conf.json`, `Cargo.toml`, `CHANGELOG.md`, lockfile) are already modified. To roll back:

```bash
git checkout -- package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml CHANGELOG.md bun.lock
```

Do not tag or commit a failed release state. Fix the blocker, then restart from Step 3.

### 7. Smoke test artifacts

Prototype release:

- Launch built app.
- Select or detect external `omp`.
- Start `omp acp`.
- Complete ACP initialize/authenticate.
- Create a session.
- Send a prompt.
- Confirm streaming transcript, tool card rendering, and permission UI still work.

Product sidecar release:

- Run bundled `omp --smoke-test` from inside the packaged app resources, not from PATH.
- Verify worker-host entry contract, stats sync worker, and tiny-model subprocess.
- Re-sign app bundle after nested sidecar signing; then notarize, staple, and recreate DMG.

### 8. Commit and tag

Only after verification passes and Dr. Lin explicitly authorized a release commit and tag. A request to “tag it” authorizes the tag only; it does not authorize creating the release commit. Because a release tag must point at a committed, reproducible state, a tag-only request still requires separate commit authorization before creating the tag. A request to “release” authorizes neither commit nor push by itself.

Check existing tag convention before choosing the tag name:

```bash
git tag --list
```

Default to `ompd-v{version}` only when the repo has no established release-tag convention.

```bash
git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml CHANGELOG.md
git add bun.lock 2>/dev/null || true
git status --short
# Invoke the required commit-message skill/command, then commit with its output.
git tag -a "ompd-v{version}" -m "Release OMPD {version}"  # or existing repo convention
```

For the **first release** (project freshly scaffolded), many new files exist beyond the version-sync set. In that case, `git add -A` is appropriate. For subsequent releases, the explicit list above covers the standard version-sync changes; review `git status --short` output and add any additional release-generated files (e.g., generated icons under `src-tauri/icons/`).
If this repo already has a tag convention, follow existing tags instead of inventing a new one. Never create a tag that points to a commit unable to reproduce the artifacts.

### 9. Report result

Return:

- version
- release kind
- commit hash and tag
- platforms built
- artifact paths and sizes
- verification commands and observed pass/fail output
- skipped items with explicit reason
- branch push status and tag push status
- next manual commands

Push only what Dr. Lin explicitly requested:

```bash
git push              # only when branch push is authorized
git push --tags       # only when tag push is authorized
```

## Prototype vs Product Release

| Area | Prototype release | Product sidecar release |
|---|---|---|
| `omp` binary | External selected binary | Bundled Tauri sidecar |
| Permission model | Minimal Tauri command allowlist | Minimal plus scoped sidecar execute |
| Acceptance | App launches external `omp acp` | Bundled `omp --smoke-test` passes from app bundle |
| Risk | PATH/version mismatch | Signing, notarization, resources, cross-platform sidecar packaging |
| Default | yes | no; explicit approval required |

## Rationalizations to Reject

| Pressure | Correct response |
|---|---|
| “If build works, skip tests.” | No. Protocol/reducer/security/smoke tests define releasability. |
| “Local changes are fine; tag anyway.” | No. Release tags must reproduce artifacts from committed state. |
| “Push tags as part of release.” | Only with explicit tag-push authorization; branch push is separate. |
| “Scripts missing; use cargo/tauri directly.” | No. Missing scripts mean release prerequisites are incomplete. |
| “skipBuild is faster; still tag it.” | No. No built artifact means no release tag. |

## Common Mistakes

- Using Palangent's `version.sh`; OMPD plan uses `scripts/version.ts`.
- Copying Palangent `fs`/`shell`/`sql` permissions.
- Building from dirty worktree and tagging later.
- Treating Windows cross-build as an installer build.
- Running `omp --smoke-test` from PATH instead of the packaged sidecar.
- Claiming release success without artifact paths and verification output.
- Treating tag push authorization as branch push authorization.

## Red Flags

Stop immediately if you hear or think:

- “Keep it quick / fast.”
- “Just this release.”
- “The tests are slow.”
- “The build passed, so it is enough.”
- “We can fix permissions later.”
- “The sidecar probably works.”
- “The tag can point at a nearby commit.”
- “Palangent already solved this; copy it wholesale.”

All of these mean: stop, state the release risk, and ask Dr. Lin for an explicit exception if he still wants to proceed.
