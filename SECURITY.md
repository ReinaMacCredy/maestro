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
- with `pack --branch`, a `.maestro-pack/` folder committed on the current
  branch;
- with `migrate`, the files an old install wired in (its hook files and hook
  entries, its block in `AGENTS.md` and `CLAUDE.md`, its skills and runtime),
  shown first and changed only with `--apply`.

It starts other programs in four places: `git`, to find the checkout and the
commit; the command you give to `maestro check`, run through your shell at the
checkout root; your browser, when `maestro overview` is run from a terminal;
and `powershell.exe` on Windows, to move a file to the Recycle Bin.

A store is plain text that agents and people edit. Maestro treats what it
reads there as data: nothing in an artifact, a tracker or a pack is executed.
A plain pack that comes back is applied as written, so unpack one only from a
machine you trust; a sealed pack is the checked form.

## Sealed packs

`maestro pack --to <name>` encrypts a pack for the machines named, with
X25519, HKDF-SHA256 and AES-256-GCM from `node:crypto`. The exact envelope,
the reasoning and its limits are in the comment at the top of
[`src/seal.ts`](src/seal.ts). What it is meant to give:

- only the machines a pack was sealed for, and the machine that sealed it,
  can read it;
- `maestro open` takes a file only from this machine's own key, a key you
  added with `maestro key add`, or the owner key that an environment's
  `MAESTRO_KEY` carries, and names the sender;
- `maestro unpack` takes a sealed return only from a machine the pack was
  sent to, and only for the items that pack carried; a return that the
  owner's machine opened and sealed again is refused;
- a machine that holds the key for one pack cannot make a return for another
  pack, or rewrite a pack for another recipient.

What it does not give: forward secrecy (keys are static, so a key that leaks
later reads every file sealed with it), revocation of a key already used, or
any protection once the file is opened: `maestro open` writes a readable
copy, mode 0600, beside the sealed one. The private key is a line in
`~/maestro/key`, or the `MAESTRO_KEY` variable in an environment that keeps
no files; treat both as secrets. Make one line per environment with
`maestro key new <name>` and never reuse it in another: whoever holds an
environment's line can also write files that environment opens as coming
from the owner.

## What is in scope

- Code execution without an explicit user action, in particular through
  content of a repository, a store or a pack.
- Reading or writing outside the paths listed above.
- Reading a sealed pack without one of its keys, or getting `open` or
  `unpack` to accept a sealed file its named sender did not make.
- A return that changes items its pack did not carry.
- Weaknesses in `scripts/install.sh` and `scripts/install.ps1` that let a
  third party influence what gets installed.

## What is out of scope

- Anything requiring an attacker who already has your shell or user account.
- The behavior of the coding agents that use maestro, and of Bun, Git, or any
  other external tool.
- The command you pass to `maestro check`: it runs with your authority.
- Denial of service through ordinary resource use, such as a very large store.
