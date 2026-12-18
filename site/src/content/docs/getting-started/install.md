---
title: Install
description: Install Maestro from source, verify it, update it, or remove repository wiring.
---

## Install with one command

Run this on a machine with Git and Bun:

```sh
curl -fsSL https://maestro.maccredyreina.me/install.sh | sh
```

The script clones the `main` branch into `~/.maestro/source`, runs the installer
from that checkout, and leaves the source record that future updates follow.

### Choose a source directory or branch

Set `MAESTRO_SOURCE_DIR` to replace the default source checkout and
`MAESTRO_REF` to replace the default `main` branch. The installer refuses an
existing source directory that is not a Git checkout.

## Install from a checkout

From a Maestro checkout, run:

```sh
bun bin/maestro.ts install
```

Installation copies the runtime into `~/.maestro/runtime`, writes the shim at
`~/.local/bin/maestro`, records the source in `~/.maestro/source.json`, and
sets up the current repository's store. It also creates the Hub at `~/maestro`: a
folder with the shared method `WORKFLOW.md`, the registry of repositories that
`maestro brief` reads, and the seven managed skills under `~/maestro/skills`.

Nothing loads into an agent session by default. Two flags opt in:

```sh
maestro install --hooks    # session hooks in the current repository
maestro install --skills   # skill links in ~/.claude/skills and ~/.codex/skills
```

## Verify

Read the installed version and run the read-only diagnostic:

```sh
maestro version
maestro doctor
```

`maestro doctor` checks the shim, runtime stamp, recorded source, repository
wiring, permissions, and store access. It exits zero when the report is
healthy and names the repair command when the fix is mechanical.

## Update

```sh
maestro update
```

Update fast-forwards the recorded source checkout and resynchronizes the
runtime. It refuses a dirty, diverged, missing, detached, or unreachable source
without partially updating the runtime.

## Remove repository wiring

```sh
maestro uninstall
```

Uninstall removes Maestro's hooks and their settings keys from the current
repository. It does not delete repository data, `.maestro/config`, the
machine runtime, the shim, the Hub, or the repository's line in the Hub
registry. To drop that line, run `maestro hub forget <path>`.
