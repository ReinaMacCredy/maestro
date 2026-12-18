import * as React from "react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  useTable,
  type ColumnFiltersState,
  type ExpandedState,
  type SortingState,
} from "@tanstack/react-table"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { QueueEntry } from "@/data"

import { columns } from "./columns"
import { DataTableFacetedFilter } from "./data-table-faceted-filter"
import { features } from "./data-table-features"
import { QueueDetail } from "./queue-detail"
import { queueTypes } from "./types"

export function QueueTable({ data }: { data: QueueEntry[] }) {
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    []
  )
  const [expanded, setExpanded] = React.useState<ExpandedState>({})
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "waited", desc: true },
  ])

  const table = useTable({
    features,
    data,
    columns,
    state: { columnFilters, expanded, sorting },
    getRowCanExpand: () => true,
    onColumnFiltersChange: setColumnFilters,
    onExpandedChange: setExpanded,
    onSortingChange: setSorting,
  })

  const isFiltered = table.state.columnFilters.length > 0
  const shown = table.getRowModel().rows.length

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 items-center gap-2">
          <DataTableFacetedFilter
            column={table.getColumn("type")}
            title="Type"
            options={queueTypes}
          />
          {isFiltered && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => table.resetColumnFilters()}
            >
              Reset
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} data-icon="inline-end" />
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {shown} of {data.length}, longest wait first
        </p>
      </div>
      <Card className="py-0">
        <Table className="[&_td:last-child]:pr-4 [&_th:last-child]:pr-4">
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id} colSpan={header.colSpan}>
                    {header.isPlaceholder ? null : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {shown ? (
              table.getRowModel().rows.map((row) => (
                <React.Fragment key={row.id}>
                  <TableRow
                    className="cursor-pointer"
                    onClick={() => row.toggleExpanded()}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={cell.column.id === "expand" ? "w-8" : undefined}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                  {row.getIsExpanded() && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell />
                      <TableCell colSpan={columns.length - 1}>
                        <QueueDetail entry={row.original} />
                      </TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-24 text-center">
                  Nothing of this type is waiting.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}
