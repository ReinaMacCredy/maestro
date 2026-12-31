---
title: Install
description: Install and update maestro on macOS, Linux and Windows.
---

Both installers need `git` and Bun 1.4 or newer, and both install the newest
release. Run the same line again to update.

## macOS and Linux

```sh
curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
```

The script keeps a checkout in `~/.maestro/source` and puts a `maestro`
command in `~/.local/bin`. It reports the checkout status as follows.

- a first install: `maestro <release> (<commit>) installed at <checkout>`
- nothing new: `maestro <release> (<commit>) is up to date`
- an update: `maestro <release>: <old commit> -> <new commit>`

If `~/.local/bin` is not on your `PATH`, it also prints
`maestro install: add <dir> to PATH to run maestro`.

`install.sh --help` lists its options:

```text
usage: install.sh
  Put a maestro checkout at the newest release and a maestro command on PATH.
  Run it again to update. An older maestro (0.131 and before) stays as maestro-legacy.
  MAESTRO_AGENT_GUIDE 0 skips the Codex and Claude Code guide
  MAESTRO_REPO        git URL to clone (default: the GitHub repository)
  MAESTRO_REF         branch or tag to install instead of the newest release
  MAESTRO_SOURCE_DIR  where the checkout lives (default: ~/.maestro/source)
```

## Windows

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.ps1 | iex
```

This script installs with `bun add -g`. It reads `MAESTRO_REF` (a branch or
tag instead of the newest release) and `MAESTRO_REPO`; `MAESTRO_SOURCE_DIR`
applies only to the shell script. If Bun's global bin folder is not on your
`PATH`, the script says so.

## Agent instructions

With Maestro 1.1 or later, these installers append a [short guide](/guides/tell-your-agent/)
to `AGENTS.md` in the Codex config directory and `CLAUDE.md` in the Claude Code
config directory. They look for `~/.codex` and `~/.claude` by default and
respect absolute `CODEX_HOME` and `CLAUDE_CONFIG_DIR` paths. Each directory
must already exist. Linked files and directories are skipped. Custom instructions are preserved.

Set `MAESTRO_AGENT_GUIDE=0` before installing or updating to skip automatic
setup. This leaves any existing guide in place.

## Remove the guide or uninstall

Check `maestro help` for the guide command. The 1.1.0 release predates it.
Use the same configuration paths as during setup. Preview first, then repeat
the chosen command with `--apply`.

```sh
maestro guide           # add or update only the guide
maestro guide --remove  # remove only the guide
maestro uninstall       # remove the guide and the recognized installation
```

Maestro removes only intact, recognized blocks. It moves a file to Trash
only when its marker says Maestro created it and removal leaves it empty.
It prints the path of a guide that `CLAUDE.md` links to or imports and leaves
that file to you. Review any skipped paths manually. If cleanup fails, resolve the reported
problem and retry. Project records, stores, keys and the legacy runtime stay in place.

On macOS and Linux the generated launcher and a clean default release
checkout go to Trash. Custom or modified checkouts stay on disk. On Windows
Maestro asks Bun to remove the recognized global package.

Deleting the launcher or removing the package directly bypasses cleanup.
For older releases, remove the intact guide between the opening
`<!-- maestro:guide -->` and closing `<!-- /maestro:guide -->` markers,
including both markers. Check for personal edits first.

## Tell maestro who you are

Without this, maestro uses your login name as the owner, the person whose
queue it shows. On macOS and Linux:

```sh
mkdir -p ~/maestro && echo "Ada" > ~/maestro/owner
```

On Windows, the PowerShell installer prints the same step:

```powershell
New-Item -ItemType Directory -Force "$HOME\maestro" | Out-Null; Set-Content "$HOME\maestro\owner" "Ada"
```

`MAESTRO_OWNER`, when set, takes precedence over the file. See the
[CLI reference](/reference/cli/#environment-variables).

## Check it

```sh
maestro help
```

prints the whole reference, on one page. It is reproduced in the
[CLI reference](/reference/cli/).

## Updating

Run the install line again. Maestro does not update itself:

```text
$ maestro update
maestro: maestro does not update itself; run the install line again: curl -fsSL https://raw.githubusercontent.com/ReinaMacCredy/maestro/main/scripts/install.sh | sh
```

## If an older maestro is installed

The old `maestro update` of 0.131 and before does not bring you to 1.0; you
stay on 0.131 until you run the install line. When the shell script finds the
old install, it keeps it as `maestro-legacy`, leaves its stores untouched and
prints:

```text
An older maestro was found. It still runs as maestro-legacy, and its stores are untouched.
This maestro keeps plain files instead: work, decision, hooks and skills are gone.
See what moving would do:  maestro migrate --all
Then move:                 maestro migrate --all --apply
```

[Coming from 0.131](/guides/migrate/) says what `migrate` does.
