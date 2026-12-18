import type { ReactNode } from "react"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Table } from "@/components/ui/table"

// Rows share the card's inset, so their text starts under the title; they are not clickable, so no hover tint.
export function CardTable({
  title,
  description,
  empty,
  className,
  children,
}: {
  title: string
  description: string
  empty?: { title: string; description: string }
  className?: string
  children: ReactNode
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {empty ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{empty.title}</EmptyTitle>
              <EmptyDescription>{empty.description}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table className="[&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0 [&_tr:hover]:bg-transparent">
            {children}
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
