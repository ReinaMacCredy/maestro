import { CardTable } from "@/components/card-table"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { daysSince, type Reference } from "@/data"

function refreshed(date: string) {
  const days = daysSince(date)
  return days < 1 ? "today" : `${days} d ago`
}

export function References({ references }: { references: Reference[] }) {
  const oldestFirst = [...references].sort((a, b) =>
    a.refreshed.localeCompare(b.refreshed)
  )

  return (
    <CardTable
      title="Reference pages"
      description="Oldest refresh first."
      empty={
        references.length
          ? undefined
          : { title: "No living documents", description: "Reference pages and other living artifacts show here." }
      }
    >
      <TableHeader>
        <TableRow>
          <TableHead>Page</TableHead>
          <TableHead className="text-right">Refreshed</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {oldestFirst.map((reference) => (
          <TableRow key={reference.path}>
            <TableCell className="max-w-0 w-full">
              <div className="truncate font-medium">{reference.title}</div>
              <div className="truncate text-muted-foreground">
                {reference.store} · {reference.owner}
              </div>
            </TableCell>
            <TableCell className="text-right text-muted-foreground tabular-nums">
              {refreshed(reference.refreshed)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </CardTable>
  )
}
