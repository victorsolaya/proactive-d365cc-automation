import type {
  DeliveryTaskSnapshot,
  TrackedDeliveryTask,
} from "@/features/simulator/types"

import { getDeliveryTask, isTerminalTaskStatus } from "./ccaas.server"
import { getSettings } from "./config.server"
import { errorMessage, guidOrNull } from "./dataverse-client.server"

/**
 * Registry of proactive delivery tasks the monitor is watching.
 *
 * Tasks arrive either from an experiment started here or from a manual id
 * entered by the tester (journey-triggered runs never pass through this app).
 * Snapshots are refreshed lazily on read so no background timer is needed and
 * a restart simply loses the watch list, like the rest of the simulator state.
 */

type TaskEntry = {
  deliveryTaskId: string
  requestId: string | null
  configId: string | null
  contactIds: string[]
  trackedAtMs: number
  lastPolledAtMs: number | null
  pollError: string | null
  snapshot: DeliveryTaskSnapshot | null
  /** Set once a terminal status arrives, so polling stops. */
  settledAtMs: number | null
}

const tasks = new Map<string, TaskEntry>()

/** In-flight polls, so concurrent reads share one Dataverse request per task. */
const inFlight = new Map<string, Promise<void>>()

export function resetDeliveryTaskRegistry(): void {
  tasks.clear()
  inFlight.clear()
}

export function trackDeliveryTask({
  deliveryTaskId,
  requestId = null,
  configId = null,
  contactIds = [],
}: {
  deliveryTaskId: string
  requestId?: string | null
  configId?: string | null
  contactIds?: string[]
}): string {
  const guid = guidOrNull(deliveryTaskId)
  if (!guid) throw new Error(`'${deliveryTaskId}' is not a valid task id.`)

  const key = guid.toLowerCase()
  const existing = tasks.get(key)

  tasks.set(key, {
    deliveryTaskId: guid,
    // Re-tracking keeps whatever context the first registration carried.
    requestId: requestId ?? existing?.requestId ?? null,
    configId: configId ?? existing?.configId ?? null,
    contactIds: contactIds.length ? contactIds : (existing?.contactIds ?? []),
    trackedAtMs: existing?.trackedAtMs ?? Date.now(),
    lastPolledAtMs: existing?.lastPolledAtMs ?? null,
    pollError: existing?.pollError ?? null,
    snapshot: existing?.snapshot ?? null,
    settledAtMs: existing?.settledAtMs ?? null,
  })

  return guid
}

export function untrackDeliveryTask(deliveryTaskId: string): boolean {
  const guid = guidOrNull(deliveryTaskId)
  return guid ? tasks.delete(guid.toLowerCase()) : false
}

/**
 * Refreshes every stale task and returns the watch list, newest first.
 * Terminal tasks are never re-polled and drop off after the retention window.
 */
export async function deliveryTasks(): Promise<TrackedDeliveryTask[]> {
  pruneSettledTasks()

  const { deliveryTaskPollMs } = getSettings()
  const now = Date.now()
  const stale = Array.from(tasks.values()).filter(
    (entry) =>
      entry.settledAtMs === null &&
      (entry.lastPolledAtMs === null ||
        now - entry.lastPolledAtMs >= deliveryTaskPollMs)
  )

  await Promise.all(stale.map((entry) => pollTask(entry.deliveryTaskId)))

  return Array.from(tasks.values())
    .sort((left, right) => right.trackedAtMs - left.trackedAtMs)
    .map(toTrackedDeliveryTask)
}

/** Forces a refresh regardless of the poll interval. */
export async function refreshDeliveryTask(
  deliveryTaskId: string
): Promise<TrackedDeliveryTask | null> {
  const guid = guidOrNull(deliveryTaskId)
  if (!guid) return null

  await pollTask(guid)
  const entry = tasks.get(guid.toLowerCase())
  return entry ? toTrackedDeliveryTask(entry) : null
}

async function pollTask(deliveryTaskId: string): Promise<void> {
  const key = deliveryTaskId.toLowerCase()
  const pending = inFlight.get(key)
  if (pending) return pending

  const request = (async () => {
    const entry = tasks.get(key)
    if (!entry) return

    try {
      const snapshot = await getDeliveryTask(entry.deliveryTaskId)
      entry.snapshot = snapshot ?? entry.snapshot
      entry.pollError = snapshot ? null : "Delivery task was not found."
      if (isTerminalTaskStatus(snapshot?.status ?? null)) {
        entry.settledAtMs = Date.now()
      }
    } catch (error) {
      entry.pollError = errorMessage(error)
    } finally {
      entry.lastPolledAtMs = Date.now()
    }
  })().finally(() => {
    inFlight.delete(key)
  })

  inFlight.set(key, request)
  return request
}

function pruneSettledTasks(): void {
  const { deliveryTaskRetentionMs } = getSettings()
  if (!deliveryTaskRetentionMs) return

  const cutoff = Date.now() - deliveryTaskRetentionMs
  for (const [key, entry] of tasks) {
    if (entry.settledAtMs !== null && entry.settledAtMs < cutoff) {
      tasks.delete(key)
    }
  }
}

function toTrackedDeliveryTask(entry: TaskEntry): TrackedDeliveryTask {
  return {
    delivery_task_id: entry.deliveryTaskId,
    request_id: entry.requestId,
    config_id: entry.configId,
    contact_ids: [...entry.contactIds],
    tracked_at: new Date(entry.trackedAtMs).toISOString(),
    last_polled_at: entry.lastPolledAtMs
      ? new Date(entry.lastPolledAtMs).toISOString()
      : null,
    poll_error: entry.pollError,
    snapshot: entry.snapshot,
  }
}

/** Exposed so the assertion matrix can read snapshots without re-polling. */
export function trackedSnapshots(): DeliveryTaskSnapshot[] {
  return Array.from(tasks.values())
    .map((entry) => entry.snapshot)
    .filter((snapshot): snapshot is DeliveryTaskSnapshot => Boolean(snapshot))
}

export function markDeliveryTaskCancelled(deliveryTaskId: string): void {
  const entry = tasks.get(deliveryTaskId.toLowerCase())
  if (!entry) return

  // Show the cancel right away, then force a poll so the service confirms it.
  if (entry.snapshot)
    entry.snapshot = { ...entry.snapshot, status: "Cancelled" }
  entry.settledAtMs = null
  entry.lastPolledAtMs = null
}
