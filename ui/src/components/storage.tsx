import { CardTable } from "@/components/card-table"
import {
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatBytes, type Storage as StorageData } from "@/data"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export function Storage({ storage }: { storage: StorageData }) {
  const rows = [
    { label: "Scratch", detail: plural(storage.scratch.topics, "topic"), bytes: storage.scratch.bytes },
    { label: "Unregistered entries", detail: plural(storage.unregistered.topics, "topic"), bytes: storage.unregistered.bytes },
    { label: "Artifacts", detail: `${storage.artifacts.count} live`, bytes: storage.artifacts.bytes },
  ]

  return (
    <CardTable title="Storage" description="Measured only, not managed.">
      <TableHeader>
        <TableRow>
          <TableHead>Kind</TableHead>
          <TableHead className="text-right">Size</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((entry) => (
          <TableRow key={entry.label}>
            <TableCell className="max-w-0 w-full">
              <div className="truncate font-medium">{entry.label}</div>
              <div className="truncate text-muted-foreground">{entry.detail}</div>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatBytes(entry.bytes)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter className="bg-transparent">
        <TableRow>
          <TableCell>Total</TableCell>
          <TableCell className="text-right tabular-nums">
            {formatBytes(storage.total)}
          </TableCell>
        </TableRow>
      </TableFooter>
    </CardTable>
  )
}
