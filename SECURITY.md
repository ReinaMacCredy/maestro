# Security policy

## Supported versions

Only the newest release of the 1.x line is supported; update by running the
install line in the README again. The 0.131 line (the SQLite maestro) gets no
fixes.

## Reporting a vulnerability

Report privately through GitHub's
[private vulnerability reporting](https://github.com/ReinaMacCredy/maestro/security/advisories/new)
on this repository. Do not open a public issue, pull request, or discussion for
a suspected vulnerability.

A report is most useful when it names the affected file and line, the exact
commands or repository state that reach the problem, and what an attacker gains.

Expect an acknowledgement within seven days. This is a single-maintainer
project with no paid support and no bounty; fixes land on `main` and are
announced in `CHANGELOG.md`.

## What maestro does on your machine

Maestro is a command you run. It has no daemon, no hooks, no plugins, and it
makes no network request. It reads and writes:

- `.maestro/` in the main checkout of the repository you are in, and
  `~/maestro`;
- the system Trash, where ended artifacts go (`~/.Trash`, the XDG home trash,
  or the Recycle Bin; `MAESTRO_TRASH` names a folder instead);
- with `migrate`, the files an old install wired in (its hook files and hook
  entries, its block in `AGENTS.md` and `CLAUDE.md`, its skills and runtime),
  shown first and changed only with `--apply`.

It starts other programs in four places: `git`, to find the checkout and the
commit; the command you give to `maestro check`, run through your shell at the
checkout root; your browser, when `maestro overview` is run from a terminal;
and `powershell.exe` on Windows, to move a file to the Recycle Bin.

A store is plain text that agents and people edit. Maestro treats what it
reads there as data: nothing in an artifact or a tracker is executed.

## What is in scope

- Code execution without an explicit user action, in particular through
  content of a repository or a store.
- Reading or writing outside the paths listed above.
- Weaknesses in `scripts/install.sh` and `scripts/install.ps1` that let a
  third party influence what gets installed.

## What is out of scope

- Anything requiring an attacker who already has your shell or user account.
- The behavior of the coding agents that use maestro, and of Bun, Git, or any
  other external tool.
- The command you pass to `maestro check`: it runs with your authority.
- Denial of service through ordinary resource use, such as a very large store.
