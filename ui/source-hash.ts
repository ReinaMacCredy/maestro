import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const SKIP = new Set(["node_modules", "dist", ".DS_Store"])

function files(dir: string, rel = ""): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true })
    .filter((e) => !SKIP.has(e.name))
    .flatMap((e) => {
      const path = rel ? `${rel}/${e.name}` : e.name
      return e.isDirectory() ? files(dir, path) : [path]
    })
}

/** sha256 of every source file under the ui folder, so a test can tell the committed page is stale; line endings are normalized for Windows checkouts. */
export function uiSourceHash(dir: string): string {
  const hash = createHash("sha256")
  for (const path of files(dir).sort()) {
    hash.update(path + "\0")
    hash.update(readFileSync(join(dir, path), "utf8").replace(/\r\n/g, "\n") + "\0")
  }
  return hash.digest("hex")
}
