import { CardTable } from "@/components/card-table"
import { Badge } from "@/components/ui/badge"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { age, type Initiative } from "@/data"

export function Initiatives({
  initiatives,
  className,
}: {
  initiatives: Initiative[]
  className?: string
}) {
  return (
    <CardTable
      title="Initiatives"
      description="One tracker each, items by state."
      empty={
        initiatives.length
          ? undefined
          : { title: "No trackers", description: "An initiative shows here once it has a tracker." }
      }
      className={className}
    >
      <TableHeader>
        <TableRow>
          <TableHead>Tracker</TableHead>
          <TableHead className="text-right">Done</TableHead>
          <TableHead className="text-right">Doing</TableHead>
          <TableHead className="text-right">On you</TableHead>
          <TableHead className="text-right">Open</TableHead>
          <TableHead className="text-right">Changed</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {initiatives.map((initiative) => (
          <TableRow key={initiative.path}>
            <TableCell>
              <div className="font-medium">{initiative.topic}</div>
              <div className="text-muted-foreground">{initiative.store}</div>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {initiative.items.done}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {initiative.items.doing}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {initiative.items.waiting > 0 ? (
                <Badge>{initiative.items.waiting}</Badge>
              ) : (
                <span className="text-muted-foreground">0</span>
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {initiative.items.open}
            </TableCell>
            <TableCell className="text-right text-muted-foreground">
              {age(initiative.changed)} ago
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </CardTable>
  )
}
