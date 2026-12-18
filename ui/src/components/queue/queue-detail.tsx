import { formatBytes, type QueueEntry } from "@/data"

import { CopyField } from "./copy-field"

export function QueueDetail({ entry }: { entry: QueueEntry }) {
  const files = entry.attachments?.files
  const facts = [
    entry.id && `id ${entry.id}`,
    entry.attachments &&
      `${files} attachment${files === 1 ? "" : "s"}, ${formatBytes(entry.attachments.bytes)}`,
    entry.askedBy && `asked by ${entry.askedBy}`,
    entry.exit !== undefined && `exit ${entry.exit}`,
    entry.commit !== undefined &&
      `at ${entry.commit?.slice(0, 9) ?? "no commit"}${entry.dirty ? " (dirty)" : ""}`,
  ].filter(Boolean)

  return (
    <div className="flex max-w-3xl flex-col gap-2 py-1 whitespace-normal">
      {facts.length > 0 && (
        <p className="text-muted-foreground">{facts.join(" · ")}</p>
      )}
      {entry.tail && entry.tail.length > 0 && (
        <pre className="overflow-x-auto rounded-md bg-muted px-2.5 py-2 font-mono">
          {entry.tail.join("\n")}
        </pre>
      )}
      <CopyField label="Path" value={entry.path} />
      <CopyField label="Command" value={entry.command} />
    </div>
  )
}
