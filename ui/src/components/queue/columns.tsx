import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { createColumnHelper } from "@tanstack/react-table"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { age, minutesSince, type QueueEntry } from "@/data"

import { type QueueTableFeatures } from "./data-table-features"
import { queueTypes } from "./types"

const columnHelper = createColumnHelper<QueueTableFeatures, QueueEntry>()

export const columns = columnHelper.columns([
  columnHelper.display({
    id: "expand",
    cell: ({ row }) => (
      <Button
        variant="ghost"
        size="icon-sm"
        aria-expanded={row.getIsExpanded()}
        aria-label={row.getIsExpanded() ? "Hide details" : "Show details"}
        onClick={(event) => {
          event.stopPropagation()
          row.toggleExpanded()
        }}
      >
        <HugeiconsIcon
          icon={row.getIsExpanded() ? ArrowDown01Icon : ArrowRight01Icon}
          strokeWidth={2}
        />
      </Button>
    ),
  }),
  columnHelper.accessor("type", {
    header: "Type",
    cell: ({ row }) => {
      const type = queueTypes.find((t) => t.value === row.original.type)
      if (!type) {
        return <span>{row.original.type}</span>
      }
      return (
        <Badge variant={type.value === "red" ? "destructive" : "outline"}>
          <HugeiconsIcon icon={type.icon} strokeWidth={2} data-icon="inline-start" />
          {type.label}
        </Badge>
      )
    },
    filterFn: (row, id, value) => {
      return (value as string[]).includes(row.getValue(id))
    },
  }),
  columnHelper.accessor("title", {
    header: "Title",
    cell: ({ row }) => (
      <span className="max-w-[520px] truncate font-medium">
        {row.original.title}
      </span>
    ),
  }),
  columnHelper.display({
    id: "where",
    header: "Where",
    cell: ({ row }) => {
      const entry = row.original
      return (
        <span className="text-muted-foreground">
          {entry.store} / {entry.topic}
          {entry.item !== undefined ? ` · item ${entry.item}` : ""}
        </span>
      )
    },
  }),
  columnHelper.accessor((entry) => minutesSince(entry.since), {
    id: "waited",
    header: () => <div className="text-right">Waited</div>,
    cell: ({ row }) => (
      <div className="text-right tabular-nums">{age(row.original.since)}</div>
    ),
    sortFn: "basic",
  }),
])
