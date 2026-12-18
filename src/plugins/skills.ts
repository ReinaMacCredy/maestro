import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export const skillNames = [
  "maestro-topic",
  "maestro-coach",
  "maestro-council",
  "maestro-design",
  "maestro-questionnaire",
  "maestro-work",
  "maestro-verify",
] as const;

// Removed by the pstack port (d863), the graph deletion (d886) and d917; install deletes only our stamped copies and links to them.
export const retiredSkillNames = ["maestro-bundle", "maestro-diagnose", "maestro-explore", "maestro-graph", "maestro-improve"] as const;

const stampPattern = /<!-- maestro-skill-version: ([0-9a-f]{40}|dev) -->/;

export interface SkillSync {
  current: string[];
  retired: string[];
  legacyRemoved: string[];
  legacySkipped: string[];
  linked: string[];
  linkSkipped: string[];
  linkedCodex: string[];
  linkSkippedCodex: string[];
  skipped: string[];
  written: string[];
}

async function managedSkill(directory: string): Promise<boolean> {
  const skill = join(directory, "SKILL.md");
  if (!existsSync(skill)) return false;
  return stampPattern.test(await readFile(skill, "utf8"));
}

async function linkSkill(
  link: string,
  target: string,
  out: { linked: string[]; skipped: string[] },
  name: string,
): Promise<void> {
  try {
    const entry = await lstat(link);
    if (entry.isSymbolicLink()) {
      const current = resolve(dirname(link), await readlink(link));
      if (current === target) return;
      await rm(link, { force: true });
    } else if (await managedSkill(link)) {
      await rm(link, { recursive: true, force: true });
    } else {
      out.skipped.push(name);
      return;
    }
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
  }
  await mkdir(dirname(link), { recursive: true });
  await symlink(target, link);
  out.linked.push(name);
}

// The shared agents layer is dotfiles-versioned and holds user-owned skills;
// only dirs whose SKILL.md carries our stamp are ever rewritten.
// Released updates call this with two arguments from their post-swap script, so linking defaults to off.
export async function materializeSkills(home: string, commit: string, options: { link?: boolean } = {}): Promise<SkillSync> {
  const sourceRoot = join(import.meta.dir, "skills");
  const targetRoot = join(home, "maestro", "skills");
  const sync: SkillSync = {
    current: [],
    retired: [],
    legacyRemoved: [],
    legacySkipped: [],
    linked: [],
    linkSkipped: [],
    linkedCodex: [],
    linkSkippedCodex: [],
    skipped: [],
    written: [],
  };
  for (const name of skillNames) {
    const target = join(targetRoot, name);
    const targetSkill = join(target, "SKILL.md");
    if (existsSync(targetSkill)) {
      const existing = await readFile(targetSkill, "utf8");
      const stamp = stampPattern.exec(existing);
      if (!stamp) {
        sync.skipped.push(name);
        continue;
      }
      if (stamp[1] === commit) {
        sync.current.push(name);
        continue;
      }
    }
    await rm(target, { recursive: true, force: true });
    await mkdir(targetRoot, { recursive: true });
    await cp(join(sourceRoot, name), target, { recursive: true });
    const skill = await readFile(targetSkill, "utf8");
    await writeFile(targetSkill, skill.replace(stampPattern, `<!-- maestro-skill-version: ${commit} -->`));
    sync.written.push(name);
  }
  for (const name of skillNames) {
    const target = join(targetRoot, name);
    if (options.link) {
      await linkSkill(
        join(home, ".claude", "skills", name),
        target,
        { linked: sync.linked, skipped: sync.linkSkipped },
        name,
      );
      await linkSkill(
        join(home, ".codex", "skills", name),
        target,
        { linked: sync.linkedCodex, skipped: sync.linkSkippedCodex },
        name,
      );
    }
    const legacy = join(home, ".agents", "skills", name);
    if (!existsSync(legacy)) continue;
    if (await managedSkill(legacy)) {
      await rm(legacy, { recursive: true, force: true });
      sync.legacyRemoved.push(name);
    } else {
      sync.legacySkipped.push(name);
    }
  }
  for (const name of retiredSkillNames) {
    const target = join(targetRoot, name);
    let removed = false;
    for (const link of [join(home, ".claude", "skills", name), join(home, ".codex", "skills", name)]) {
      try {
        const entry = await lstat(link);
        if (entry.isSymbolicLink() && resolve(dirname(link), await readlink(link)) === target) {
          await rm(link, { force: true });
          removed = true;
        }
      } catch (error) {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
      }
    }
    if (await managedSkill(target)) {
      await rm(target, { recursive: true, force: true });
      removed = true;
    }
    if (removed) sync.retired.push(name);
  }
  return sync;
}

export function formatSkillSync(sync: SkillSync): string {
  const parts: string[] = [];
  if (sync.written.length > 0) parts.push(`skills wrote: ${sync.written.join(", ")}`);
  if (sync.current.length > 0) parts.push(`skills current: ${sync.current.join(", ")}`);
  if (sync.retired.length > 0) parts.push(`skills retired: ${sync.retired.join(", ")}`);
  if (sync.linked.length > 0) parts.push(`skills linked for Claude: ${sync.linked.join(", ")}`);
  if (sync.linkedCodex.length > 0) parts.push(`skills linked for Codex: ${sync.linkedCodex.join(", ")}`);
  if (sync.legacyRemoved.length > 0) {
    parts.push(`legacy skills removed from ~/.agents: ${sync.legacyRemoved.join(", ")}`);
  }
  for (const name of sync.skipped) {
    parts.push(`skills skipped: ${name} (unmanaged SKILL.md; remove it or manage it yourself)`);
  }
  for (const name of sync.linkSkipped) {
    parts.push(`skill link skipped: ${name} (unmanaged Claude skill; remove it or manage it yourself)`);
  }
  for (const name of sync.linkSkippedCodex) {
    parts.push(`skill link skipped: ${name} (unmanaged Codex skill; remove it or manage it yourself)`);
  }
  for (const name of sync.legacySkipped) {
    parts.push(`legacy skill preserved: ${name} (unmanaged ~/.agents skill)`);
  }
  return parts.join("\n");
}
