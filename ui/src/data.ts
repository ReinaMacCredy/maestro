export type QueueEntry = {
  type: string
  title: string
  store: string
  topic: string
  item?: number
  id?: string
  since: string
  path: string
  attachments?: { files: number; bytes: number }
  askedBy?: string
  exit?: number
  commit?: string | null
  dirty?: boolean | null
  tail?: string[]
  command: string
}

export type Initiative = {
  topic: string
  title: string
  store: string
  path: string
  items: { done: number; doing: number; waiting: number; open: number }
  changed: string
}

export type Reference = {
  id: string
  title: string
  store: string
  topic: string
  owner: string
  refreshed: string
  path: string
}

export type Storage = {
  scratch: { topics: number; bytes: number }
  unregistered: { topics: number; bytes: number }
  artifacts: { count: number; bytes: number }
  total: number
}

export type Overview = {
  computed: string
  stores: number
  queue: QueueEntry[]
  initiatives: Initiative[]
  references: Reference[]
  storage: Storage
}

// maestro writes the data into this element when it fills the page.
export const overview = JSON.parse(
  document.getElementById("overview-data")!.textContent!
) as Overview

const computedMs = Date.parse(overview.computed)

export function minutesSince(iso: string) {
  return Math.max(0, Math.floor((computedMs - Date.parse(iso)) / 60000))
}

export function age(iso: string) {
  const minutes = minutesSince(iso)
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h`
  return `${Math.floor(minutes / 1440)} d`
}

// A date without a time, counted in whole days to the computed date.
export function daysSince(date: string) {
  const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))
  return Math.round((day(overview.computed) - day(date)) / 86400000)
}

export function formatBytes(bytes: number) {
  if (bytes < 1000) return `${bytes} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1000
  let i = 0
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000
    i++
  }
  return `${value.toFixed(1)} ${units[i]}`
}
