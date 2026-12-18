import { Initiatives } from "@/components/initiatives"
import { QueueTable } from "@/components/queue/data-table"
import { References } from "@/components/references"
import { Storage } from "@/components/storage"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import { overview } from "@/data"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// Shown in the zone it was computed in, not converted to the reader's.
function formatComputed(iso: string) {
  const [, y, m, d, time, zone] =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}):\d{2}(.*)$/.exec(iso) ?? []
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}, ${time} (${zone})`
}

export function App() {
  const { queue, initiatives, references, storage } = overview

  return (
    <div className="mx-auto flex min-h-svh max-w-6xl flex-col gap-8 p-6 md:p-8">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-heading text-sm font-semibold">maestro</span>
        <span className="text-xs text-muted-foreground">
          Computed {formatComputed(overview.computed)} from {overview.stores}{" "}
          {overview.stores === 1 ? "store" : "stores"}
        </span>
      </header>
      <main className="flex flex-col gap-8">
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-semibold tracking-tight">
              Waiting on you
            </h1>
            <p className="text-sm text-muted-foreground">
              Open a row for its file and the command that closes it.
            </p>
          </div>
          {queue.length ? (
            <QueueTable data={queue} />
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>Nothing waits on you.</EmptyTitle>
                <EmptyDescription>
                  Decisions, reports, questions and failed checks show here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </section>
        <Separator />
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
          <Initiatives
            initiatives={initiatives}
            className="md:col-span-2 lg:col-span-1"
          />
          <References references={references} />
          <Storage storage={storage} />
        </div>
      </main>
    </div>
  )
}

export default App
