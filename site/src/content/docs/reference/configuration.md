---
title: Configuration
description: Repository plugin configuration, runtime environment variables, and machine layout.
---

## `.maestro/config`

Repository configuration is JSON with a `plugins` array. Each item has a plugin
`name` and optional `disabled` boolean. `maestro install` writes the managed
policy defaults; `maestro plugin enable <name>` and `maestro plugin disable
<name>` own lifecycle changes.

The default policy state is:

| Plugin | State |
| --- | --- |
| `policy-proof` | enabled |
| `policy-breakdown` | enabled |
| `policy-work-budget` | disabled |
| `policy-auto-pr` | disabled |

Install writes only the two enabled entries. Enabling `policy-auto-pr` is the
repository's delivery grant: the deliver step commits, pushes the branch and
opens a PR (`maestro recipe show opening-a-pr`); merge, tag and release stay
the owner's.

Policy also has a machine layer, `~/.maestro/config`, with the same shape.
The loader reads it before the repository file, and a repository entry wins
for the same plugin name. `maestro install` never writes the machine layer.

## Environment variables read by `src/`

The source inventory comes from an exhaustive search:

```sh
rg -o 'process\.env\.[A-Z_]+' src/ | sort -u
```

| Variable | Runtime use |
| --- | --- |
| `HOME` | Resolve user-level runtime, source, Hub, and registry paths. |
| `PATH` | Locate installed tools and the shim directory. |
| `MAESTRO_READ_ONLY` | With value `1`, enable fail-closed read-only mode. |
| `MAESTRO_AUTO_UPDATE` | With value `0`, suppress the source/runtime drift advisory. |
| `MAESTRO_INSTALL_REEXEC` | Internal guard for installer re-execution after runtime sync. |
| `MAESTRO_HUB_SCAFFOLD` | Internal guard that lets only the installer run `hub mark`. |

The curl installer also reads `MAESTRO_SOURCE_DIR` and `MAESTRO_REF`; those
variables live in `scripts/install.sh`, not under `src/`.

## Machine layout

| Path | Purpose |
| --- | --- |
| `~/.maestro/source/` | Default Git checkout followed by `maestro update`. |
| `~/.maestro/source.json` | Recorded source checkout metadata. |
| `~/.maestro/runtime/` | Installed TypeScript runtime and install stamp. |
| `~/.local/bin/maestro` | Bun shim that loads the installed runtime. |
| `~/maestro/` | The Hub. |
| `~/maestro/WORKFLOW.md` | The shared method every repository's agents read. |
| `~/maestro/.maestro/store.db` | Hub store. |
| `~/maestro/registry` | Registered repository paths read by `maestro brief`. |
| `~/maestro/skills/` | The seven managed Maestro skills. |
| `<git-common-root>/.maestro/store.db` | Repository store shared by linked worktrees. |
| `<git-common-root>/.maestro/maestro.db` | Older store file, never written; it stays as the archive the rebuild read. |
