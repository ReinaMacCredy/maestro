---
title: Quick start
description: A tracker, a rule, two items, a check and a report, with the real output of each command.
---

This walk-through runs in a git repository named `invoice` whose one commit holds a test file,
`tests/tokenizer.test.ts`.
Every output below is what maestro printed; absolute paths are shortened to
`...` before the repository's folder name, and the timestamps are UTC.

## Explore the project

```sh
maestro project
maestro why tests/tokenizer.test.ts --at HEAD
maestro verify tokenizer --json
```

These reads work before you create a tracker. See the
[project guide](/reference/cli/#knowledge-and-verification) to keep a rule,
review a proposal or compare test evidence.

## Optional work tracking

A tracker is one initiative. Give it a topic, a short slug that names its
folder, and a goal:

```text
$ maestro new tracker "Parser rewrite" --topic parser --goal "streaming input"
.../invoice/.maestro/topic/parser/tracker.md
```

Record each constraint the code does not show as a rule, and each piece of
work as an item. Both print the number they were given:

```text
$ maestro rule "the public API does not change" --topic parser
R1
$ maestro item add "tokenizer" --topic parser
1
$ maestro item add "parser" --topic parser
2
```

## Close an item with a check

An item is closed only with a check that passed at the current commit, or with
a statement. Without either, maestro refuses and says how:

```text
$ maestro item state 1 done --topic parser
maestro: item 1 has no passing check at HEAD 53a734ae8; maestro check 1 "<command>" --topic parser, or maestro item state 1 done --statement "<what shows it is done>" --topic parser
```

`maestro check` runs the command at the checkout root and records its exit
code, the commit and the end of its output:

```text
$ maestro check 1 "bun test tests/tokenizer.test.ts" --topic parser
bun test v1.4.0 (34cbb9a40)

tests/tokenizer.test.ts:
(pass) tokenizer [0.01ms]

 1 pass
 0 fail
Ran 1 test across 1 file. [9.00ms]
maestro: check 1 passed, exit 0 at 53a734ae8, 0.0 s: bun test tests/tokenizer.test.ts
$ maestro item state 1 done --topic parser
#1 done tokenizer
```

The second command confirms the item number, new state and title.

## Write something for a person to read

```text
$ maestro new report "Tokenizer benchmark" --topic parser
.../invoice/.maestro/topic/parser/a261220-3w5m-tokenizer-benchmark.md
```

The file is plain markdown with a header; write the report in it. A report is
read by you by default, so it now waits in your queue:

```text
$ maestro queue
waiting on Ada, computed 2026-12-20T12:23:26+00:00, 1 store
read  a261220-3w5m  Tokenizer benchmark  invoice
```

## Read the tracker

`maestro show` lists topics with a tracker or live artifact. The topic view
shows active items and counts finished ones.

```text
$ maestro show
parser  tracker  1 live  last change 2026-12-20 12:23
$ maestro show parser
# Parser rewrite

## Goals

- streaming input

## Rules

R1. the public API does not change

## Items

#2 open    parser (owner Ada) 2026-12-20
1 done, 0 dropped

## Artifacts
a261220-3w5m  report  waiting  Ada  Tokenizer benchmark

7 log lines: maestro show parser --log
maestro show parser <n> for one item, maestro show parser --all for all items
```

Run `maestro show parser 1` for the full check output tail and the signal
that this check was never seen failing. Use `maestro show parser --all` to
include finished items or `maestro show parser --log` for the history.

The store is three plain files in the repository's main checkout:

```text
$ find .maestro -type f | sort
.maestro/topic/parser/a261220-3w5m-tokenizer-benchmark.md
.maestro/topic/parser/tracker.log
.maestro/topic/parser/tracker.md
```

## End the report

Once you have read the report, say what to keep. As the reader and owner,
record your words with `--said`.

```text
$ maestro done a261220-3w5m
maestro: say what to keep from a261220-3w5m; maestro done a261220-3w5m --keep <file>... or maestro done a261220-3w5m --nothing
$ maestro done a261220-3w5m --nothing --said "I read it"
.../Trash/a261220-3w5m-tokenizer-benchmark.md
```

The file goes to the Trash and the command prints where it went. This run set
`MAESTRO_TRASH` to a folder named `Trash`; without it, the file goes to the
system's own Trash. The queue is empty again:

```text
$ maestro queue
waiting on Ada, computed 2026-12-20T12:23:26+00:00, 1 store
nothing waits on Ada
```

## Next

- [Tell your agent](/guides/tell-your-agent/) so that it keeps the tracker for
  you.
- [Artifacts and trackers](/concepts/artifacts-and-trackers/) for the rest of
  the model.
