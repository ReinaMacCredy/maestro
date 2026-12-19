# Contributing

Maestro is a single-maintainer project. Contributions are welcome; the rules
below keep the tool small, so a change that ignores them will be asked to
change rather than merged.

## Toolchain

[Bun](https://bun.sh) 1.4.0 or newer, and Git. Nothing else: no runtime
dependencies, no second package manager, no build step for the CLI.

```sh
git clone https://github.com/ReinaMacCredy/maestro.git
cd maestro
bun install
bun test
bunx tsc --noEmit
```

CI runs the same two commands on Linux, macOS and Windows, and
`shellcheck scripts/install.sh`.

## Layout

- `bin/maestro.ts` is the entry point; `src/` is the whole CLI, one file per
  group of commands (`cli.ts` parses and holds the help page).
- `src/migrate.ts` is the only file that reads SQLite, for stores of
  maestro 0.131 and earlier.
- `src/seal.ts` is the encryption of packs.
- `ui/` builds the single page `maestro overview` writes; its built template
  is committed, and a test fails when it is stale.
- `scripts/install.sh` and `scripts/install.ps1` are the whole install and
  update path. The CLI does not install or update itself.
- `site/` is the documentation site.
- `tests/` is `bun:test`.

## Rules a change has to keep

- Plain files only: no database, daemon, hook, plugin or background process.
  Every list is computed by scanning the files when a command runs.
- The help page is the reference and stays one page (a test counts its lines).
- Tests are hermetic: every run of the CLI uses a temporary HOME and a
  repository created under the system temp directory. `tests/helpers.ts`
  refuses anything else. Never run the CLI under test against your real HOME.
- A refusal names what is wrong and a command that works.
- Behavior has to hold on Linux, macOS and Windows.

## How a change should arrive

Test-first: a failing test that names the behavior, the smallest change that
makes it pass, then the whole suite. One logical change per commit, with a
message that says what changed. Do not reformat, rename or tidy code the
change does not touch.

## Reporting problems

Bugs and feature ideas go to
[GitHub issues](https://github.com/ReinaMacCredy/maestro/issues). Suspected
vulnerabilities go through the private channel in
[SECURITY.md](SECURITY.md), never a public issue.

## License

By contributing you agree that your contribution is licensed under the MIT
license in [LICENSE](LICENSE).
