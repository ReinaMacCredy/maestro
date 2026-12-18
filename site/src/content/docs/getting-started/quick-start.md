---
title: Quick start
description: A tracker, a rule, two items, a check and a report, with the real output of each command.
---

This walk-through runs in a git repository named `invoice` whose one commit holds a test file,
`tests/tokenizer.test.ts`.
Every output below is what maestro printed; absolute paths are shortened to
`...` before the repository's folder name, and the timestamps are UTC.

## Start a tracker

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
maestro: item 1 has no passing check at HEAD d12ccd135; maestro check 1 "<command>" --topic parser, or maestro item state 1 done --statement "<what shows it is done>" --topic parser
```

`maestro check` runs the command at the checkout root and records its exit
code, the commit and the end of its output:

```text
$ maestro check 1 "bun test tests/tokenizer.test.ts" --topic parser
bun test v1.4.0 (34cbb9a40)

 1 pass
 0 fail
Ran 1 test across 1 file. [7.00ms]
maestro: check 1 passed, exit 0 at d12ccd135, 0.0 s: bun test tests/tokenizer.test.ts
$ maestro item state 1 done --topic parser
```

The second command prints nothing: the item is done.

## Write something for a person to read

```text
$ maestro new report "Tokenizer benchmark" --topic parser
.../invoice/.maestro/topic/parser/a261218-zmhf-tokenizer-benchmark.md
```

The file is plain markdown with a header; write the report in it. A report is
read by you by default, so it now waits in your queue:

```text
$ maestro queue
waiting on Ada, computed 2026-12-18T19:56:22+00:00, 1 store
read  a261218-zmhf  Tokenizer benchmark  invoice
```

## Read the tracker

`maestro show` lists the topics of the store, and `maestro show <topic>` prints
the tracker:

```text
$ maestro show
parser  tracker  1 live  last change 2026-12-18 19:56
$ maestro show parser
---
id: a261218-havk
kind: tracker
life: living
reader: all
serves: parser
status: open
created: 2026-12-18
owner: Ada
refreshed: 2026-12-18
---
# Parser rewrite

## Goals

- streaming input

## Rules

R1. the public API does not change

## Items

#1 done    tokenizer (owner Ada)
    check: exit 0 at d12ccd135, 0.0 s: bun test tests/tokenizer.test.ts
    signal: closed on a check never seen failing
#2 open    parser (owner Ada)

## Log

- 2026-12-18T19:56:22+00:00 agent: artifact.new a261218-zmhf report "Tokenizer benchmark"
- 2026-12-18T19:56:22+00:00 agent: item.state 1 done on the check at d12ccd135
- 2026-12-18T19:56:22+00:00 agent: check 1 exit 0 at d12ccd135, 0.0 s: bun test tests/tokenizer.test.ts
- 2026-12-18T19:56:22+00:00 agent: item.add 2 "parser" (owner Ada)
- 2026-12-18T19:56:21+00:00 agent: item.add 1 "tokenizer" (owner Ada)
- 2026-12-18T19:56:21+00:00 agent: rule: the public API does not change
- 2026-12-18T19:56:21+00:00 agent: open "Parser rewrite"
```

The `signal` line under item 1 is one of the two signals described in
[Artifacts and trackers](/concepts/artifacts-and-trackers/#two-signals): the
check was never seen failing, which is worth a look before you trust it.

The store is three plain files in the repository's main checkout:

```text
$ find .maestro -type f | sort
.maestro/topic/parser/a261218-zmhf-tokenizer-benchmark.md
.maestro/topic/parser/tracker.log
.maestro/topic/parser/tracker.md
```

## End the report

Once you have read the report, end it. Maestro asks what to keep:

```text
$ maestro done a261218-zmhf
maestro: say what to keep from a261218-zmhf; maestro done a261218-zmhf --keep <file>... or maestro done a261218-zmhf --nothing
$ maestro done a261218-zmhf --nothing
.../Trash/a261218-zmhf-tokenizer-benchmark.md
```

The file goes to the Trash and the command prints where it went. This run set
`MAESTRO_TRASH` to a folder named `Trash`; without it, the file goes to the
system's own Trash. The queue is empty again:

```text
$ maestro queue
waiting on Ada, computed 2026-12-18T19:56:22+00:00, 1 store
nothing waits on Ada
```

## Next

- [Tell your agent](/guides/tell-your-agent/) so that it keeps the tracker for
  you.
- [Artifacts and trackers](/concepts/artifacts-and-trackers/) for the rest of
  the model.
