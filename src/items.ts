import { Fail, git, ownerName, storeForTopic, type Store } from "./store.ts";
import { STATES, checkLine, readLog, replay, update, type Body, type Check, type State } from "./tracker.ts";
import { join } from "node:path";

function needItem(s: State | null, n: number): void {
  if (s && !s.items.has(n)) throw new Fail(`topic ${s.topic} has no item ${n}`, `maestro show ${s.topic}`);
}

function itemNumber(raw: string | undefined, usage: string): number {
  const n = Number(raw);
  if (!raw || !Number.isInteger(n) || n < 1) throw new Fail("an item number is needed", usage, 2);
  return n;
}

export function head(dir: string | null): string | null {
  return dir ? git(dir, "rev-parse", "HEAD") : null;
}

export type ItemArgs = { owner?: string; statement?: string; ask?: string; answer?: string };

function confirmation(s: State, n: number): string {
  const it = s.items.get(n)!;
  return `#${n} ${it.state} ${Array.from(it.title.replace(/[\r\n]+/g, " ")).slice(0, 80).join("")}`;
}

export function cmdItem(base: Store, topic: string, sub: string | undefined, rest: string[], o: ItemArgs, by: string): string {
  const store = storeForTopic(base, topic);
  if (sub === "add") {
    const title = rest[0];
    if (!title) throw new Fail("item add needs a title", `maestro item add "<title>" --topic ${topic}`, 2);
    let n = 0;
    update(store, topic, by, (s) => {
      n = Math.max(0, ...s!.items.keys()) + 1;
      return [{ op: "item.add", n, title, owner: o.owner ?? ownerName() }];
    });
    return String(n);
  }
  if (sub === "note") {
    const n = itemNumber(rest[0], `maestro item note <n> "<text>" --topic ${topic}`);
    if (!rest[1]) throw new Fail("item note needs a text", `maestro item note ${n} "<text>" --topic ${topic}`, 2);
    const updated = update(store, topic, by, (s) => (needItem(s, n), [{ op: "item.note", n, text: rest[1] }]));
    return confirmation(updated, n);
  }
  if (sub === "state") {
    const n = itemNumber(rest[0], `maestro item state <n> <${STATES.join("|")}> --topic ${topic}`);
    const state = rest[1] ?? "";
    if (!STATES.includes(state)) throw new Fail(`unknown state "${state}"`, `maestro item state ${n} <${STATES.join("|")}> --topic ${topic}`, 2);
    if (o.ask && state !== "waiting") throw new Fail("--ask goes with the waiting state", `maestro item state ${n} waiting --ask "<question>" --topic ${topic}`, 2);
    if (o.answer !== undefined && (state === "waiting" || !o.answer.trim()))
      throw new Fail(state === "waiting" ? "--answer takes the item out of waiting" : "--answer needs a text", `maestro item state ${n} ${state === "waiting" ? "<open|doing>" : state} --topic ${topic} --answer "<your answer>"`, 2);
    const now = head(store.checkout);
    const updated = update(store, topic, by, (s) => {
      needItem(s, n);
      const it = s!.items.get(n)!;
      const lines: Body[] = [];
      if (o.answer !== undefined) {
        if (it.state !== "waiting") throw new Fail(`item ${n} is ${it.state}, not waiting on an answer`, `maestro show ${topic}`);
        lines.push({ op: "item.note", n, text: `answer${it.ask ? ` to ${JSON.stringify(it.ask)}` : ""}: ${o.answer}` });
      }
      const body: Body = { op: "item.state", n, state };
      if (o.statement) body.statement = o.statement;
      else if (state === "done") {
        const c = it.check;
        if (!c || c.exit !== 0 || !now || c.commit !== now)
          throw new Fail(
            `item ${n} has no passing check at HEAD ${now?.slice(0, 9) ?? "(no commit)"}${c ? ` (latest: ${checkLine(c)})` : ""}`,
            `maestro check ${n} "<command>" --topic ${topic}, or maestro item state ${n} done --statement "<what shows it is done>" --topic ${topic}`,
          );
        body.check = c.commit;
      }
      if (o.ask) body.ask = o.ask;
      return [...lines, body];
    });
    return confirmation(updated, n);
  }
  throw new Fail(`unknown item command "${sub ?? ""}"`, `maestro item add|note|state ... --topic ${topic}`, 2);
}

export function cmdRule(base: Store, topic: string, text: string | undefined, by: string): string {
  if (!text) throw new Fail("rule needs a text", `maestro rule "<text>" --topic ${topic}`, 2);
  const s = update(storeForTopic(base, topic), topic, by, () => [{ op: "rule", text }]);
  return `R${s.rules.length}`;
}

async function pump(stream: ReadableStream<Uint8Array>, out: NodeJS.WriteStream, sink: string[]): Promise<void> {
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    out.write(chunk);
    sink.push(decoder.decode(chunk, { stream: true }));
  }
}

function hasPipe(cmd: string, win: boolean): boolean {
  let quote = "";
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (win ? !quote && c === "^" : quote !== "'" && c === "\\") i++;
    else if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || (!win && c === "'")) quote = c;
    else if (c === "|") {
      if (cmd[i + 1] !== "|") return true;
      i++;
    }
  }
  return false;
}

export async function cmdCheck(base: Store, topic: string, rawN: string | undefined, cmd: string | undefined, by: string, cwd: string): Promise<number> {
  const store = storeForTopic(base, topic);
  const n = itemNumber(rawN, `maestro check <n> "<command>" --topic ${topic}`);
  if (!cmd) throw new Fail("check needs a command", `maestro check ${n} "<command>" --topic ${topic}`, 2);
  const s = replay(topic, readLog(join(store.dir, "topic", topic)));
  if (!s) throw new Fail(`topic ${topic} has no tracker`, `maestro new tracker "<title>" --topic ${topic}`);
  needItem(s, n);

  const root = store.checkout ?? cwd;
  const commit = head(store.checkout);
  const dirty = store.checkout ? (git(root, "status", "--porcelain") ?? "") !== "" : null;
  // the way Node runs shell: true on Windows: cmd.exe strips the outer quotes itself, so Bun must not escape inner ones
  const win = process.platform === "win32";
  const bash = !win && Bun.which("bash");
  if (!bash && hasPipe(cmd, win))
    process.stderr.write("maestro: no pipefail available. The recorded exit code is that of the last command only.\n");
  const shell = win ? [process.env.ComSpec || "cmd.exe", "/d", "/s", "/c", `"${cmd}"`] : bash ? [bash, "-o", "pipefail", "-c", cmd] : ["sh", "-c", cmd];
  const t0 = performance.now();
  // this machine's private key stays with maestro: the command's output lands in tracker.log
  const env = { ...process.env };
  delete env.MAESTRO_KEY;
  const proc = Bun.spawn(shell, { cwd: root, env, stdin: "inherit", stdout: "pipe", stderr: "pipe", windowsVerbatimArguments: win });
  const output: string[] = [];
  await Promise.all([pump(proc.stdout, process.stdout, output), pump(proc.stderr, process.stderr, output)]);
  const exit = await proc.exited;
  const ms = Math.round(performance.now() - t0);
  const text = output.join("").replace(/[\r\n]+$/, "");
  const tail = text ? text.split(/\r?\n/).slice(-20) : [];
  const check = { n, cmd, exit, commit, dirty, ms, tail };
  update(store, topic, by, () => [{ op: "check", ...check }]);
  process.stderr.write(`maestro: check ${n} ${exit === 0 ? "passed" : "failed"}, ${checkLine(check as Check)}\n`);
  return exit === 0 ? 0 : 1;
}
