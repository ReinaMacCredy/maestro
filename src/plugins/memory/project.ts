import { existsSync, readdirSync, type Dirent } from "node:fs";
import { basename, dirname, join, parse } from "node:path";

export const encode = (path: string) => path.replace(/[^A-Za-z0-9]/g, "-");

function directoriesEncodedAs(encoded: string, root: string): string[] {
  const found: string[] = [];
  const walk = (directory: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = join(directory, entry.name);
      const name = encode(path);
      if (name === encoded) found.push(path);
      else if (encoded.startsWith(`${name}-`)) walk(path);
    }
  };
  walk(root);
  return found;
}

export function memoryProject(sourcePath: string): string | null {
  const memory = dirname(sourcePath);
  const project = dirname(memory);
  const projects = dirname(project);
  if (basename(memory) !== "memory" || basename(projects) !== "projects" || basename(dirname(projects)) !== ".claude") return null;
  const matches = directoriesEncodedAs(basename(project), parse(sourcePath).root);
  const [match] = matches;
  return matches.length === 1 && match !== undefined && existsSync(join(match, ".git")) ? match : null;
}
