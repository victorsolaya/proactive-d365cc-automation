import {
  AlertTriangleIcon,
  ClockIcon,
  PhoneForwardedIcon,
  PlusIcon,
  RepeatIcon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import type { ReactNode } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

import type {
  ContactChainingStatus,
  DeliveryTaskDelivery,
  DeliveryTaskSnapshot,
  TrackedDeliveryTask,
} from "../types"
import { Section } from "./section"
import { SensitiveValue } from "./sensitive-value"
import { StatusBadge, statusToneClass } from "./status-badge"

/**
 * Delivery task state from CCaaS_GetDeliveryTasks: retry counters, the next
 * scheduled attempt, contact chaining progress, and the per-attempt SIP result
 * that the proactive delivery table alone does not expose.
 */
export function DeliveryTaskPanel({
  tasks,
  isLoading,
  error,
  trackError,
  cancelError,
  isTracking,
  isCancelling,
  taskTrackingAvailable,
  revealSensitive,
  onTrack,
  onCancel,
  onUntrack,
}: {
  tasks: TrackedDeliveryTask[]
  isLoading: boolean
  error: Error | null
  trackError: Error | null
  cancelError: Error | null
  isTracking: boolean
  isCancelling: boolean
  taskTrackingAvailable: boolean | null
  revealSensitive: boolean
  onTrack: (deliveryTaskId: string) => void
  onCancel: (deliveryTaskId: string) => void
  onUntrack: (deliveryTaskId: string) => void
}) {
  const [manualId, setManualId] = React.useState("")

  const submitManualId = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = manualId.trim()
    if (!trimmed) return
    onTrack(trimmed)
    setManualId("")
  }

  return (
    <Section
      title="Delivery Tasks"
      meta={error ? "CCaaS_GetDeliveryTasks failed" : `${tasks.length} tracked`}
    >
      {error ? <PanelNotice tone="destructive" text={error.message} /> : null}
      {trackError ? (
        <PanelNotice tone="destructive" text={trackError.message} />
      ) : null}
      {cancelError ? (
        <PanelNotice tone="destructive" text={cancelError.message} />
      ) : null}
      {taskTrackingAvailable === false ? (
        <PanelNotice
          tone="warning"
          text="This environment only exposes CCaaS_CreateProactiveVoiceDelivery, which returns no delivery task id. Task tracking and SIP outcomes stay empty for runs started here."
        />
      ) : null}

      <form
        onSubmit={submitManualId}
        className="flex flex-wrap items-center gap-2 border-b px-4 py-3"
      >
        <label
          htmlFor="delivery-task-id"
          className="text-sm text-muted-foreground"
        >
          Track task id
        </label>
        <Input
          id="delivery-task-id"
          value={manualId}
          onChange={(event) => setManualId(event.target.value)}
          placeholder="00000000-0000-0000-0000-000000000000"
          className="w-[22rem] font-mono text-xs"
        />
        <Button type="submit" variant="outline" disabled={isTracking}>
          <PlusIcon />
          Track
        </Button>
        <span className="text-xs text-muted-foreground">
          Use this for runs started by a journey, where the task id never passes
          through the simulator.
        </span>
      </form>

      {tasks.length ? (
        <div className="divide-y">
          {tasks.map((task) => (
            <TaskRow
              key={task.delivery_task_id}
              task={task}
              isCancelling={isCancelling}
              revealSensitive={revealSensitive}
              onCancel={onCancel}
              onUntrack={onUntrack}
            />
          ))}
        </div>
      ) : (
        <div className="px-4 py-3 text-sm text-muted-foreground">
          {isLoading ? "Loading delivery tasks" : "No tracked delivery tasks"}
        </div>
      )}
    </Section>
  )
}

function TaskRow({
  task,
  isCancelling,
  revealSensitive,
  onCancel,
  onUntrack,
}: {
  task: TrackedDeliveryTask
  isCancelling: boolean
  revealSensitive: boolean
  onCancel: (deliveryTaskId: string) => void
  onUntrack: (deliveryTaskId: string) => void
}) {
  const snapshot = task.snapshot

  return (
    <div className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge value={snapshot?.status ?? "unknown"} />
        {snapshot?.channel_type ? (
          <Badge variant="outline">{snapshot.channel_type}</Badge>
        ) : null}
        <RetryBadge snapshot={snapshot} />
        {snapshot?.customer_reached ? (
          <Badge
            variant="outline"
            className="border-success/35 bg-success/10 text-success"
          >
            customer reached
          </Badge>
        ) : null}
        {snapshot?.fallback_attempted ? (
          <Badge variant="outline">fallback attempted</Badge>
        ) : null}

        <span className="ml-auto flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={isCancelling}
            onClick={() => onCancel(task.delivery_task_id)}
            title="Cancel all pending and future attempts for this task"
          >
            Cancel task
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onUntrack(task.delivery_task_id)}
            title="Stop watching this task without cancelling it"
            aria-label="Stop watching this task"
          >
            <XIcon />
          </Button>
        </span>
      </div>

      <div className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <Detail label="Task">
          <SensitiveValue
            value={task.delivery_task_id}
            reveal={revealSensitive}
            kind="guid"
          />
        </Detail>
        <Detail label="Request">
          <SensitiveValue
            value={snapshot?.request_id ?? task.request_id}
            reveal={revealSensitive}
            kind="guid"
          />
        </Detail>
        <Detail label="Next attempt" icon={<ClockIcon className="size-3" />}>
          {formatTimestamp(snapshot?.next_scheduled_time)}
        </Detail>
        <Detail label="Last attempt">
          {formatTimestamp(snapshot?.last_attempted_time)}
        </Detail>
        <Detail label="Expires">
          {formatTimestamp(snapshot?.expiration_date)}
        </Detail>
        <Detail label="Reattempt delay">
          {snapshot?.reattempt_delay === null ||
          snapshot?.reattempt_delay === undefined
            ? "-"
            : `${snapshot.reattempt_delay}`}
        </Detail>
        {snapshot?.callback_attempt_count ? (
          <Detail label="Callback attempts">
            {String(snapshot.callback_attempt_count)}
          </Detail>
        ) : null}
        <Detail label="Polled">{formatTimestamp(task.last_polled_at)}</Detail>
      </div>

      {task.poll_error ? (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{task.poll_error}</span>
        </div>
      ) : null}

      {snapshot?.contact_chaining_status ? (
        <ChainingBreadcrumb
          chaining={snapshot.contact_chaining_status}
          revealSensitive={revealSensitive}
        />
      ) : null}

      {snapshot?.deliveries.length ? (
        <DeliveryAttempts deliveries={snapshot.deliveries} />
      ) : null}
    </div>
  )
}

function RetryBadge({ snapshot }: { snapshot: DeliveryTaskSnapshot | null }) {
  if (!snapshot || snapshot.retry_count === null) return null

  const exhausted =
    snapshot.max_retry_count !== null &&
    snapshot.retry_count >= snapshot.max_retry_count

  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1",
        exhausted && "border-warning/35 bg-warning/10 text-warning"
      )}
    >
      <RepeatIcon className="size-3" />
      {snapshot.retry_count}
      {snapshot.max_retry_count === null ? "" : `/${snapshot.max_retry_count}`}
    </Badge>
  )
}

/** Which contact and which phone type the chaining loop is currently on. */
function ChainingBreadcrumb({
  chaining,
  revealSensitive,
}: {
  chaining: ContactChainingStatus
  revealSensitive: boolean
}) {
  const parts: ReactNode[] = [
    `loop ${chaining.current_loop_number ?? "?"}`,
    `contact ${indexLabel(chaining.current_contact_index_attempted)}${
      chaining.total_contacts_in_chain
        ? `/${chaining.total_contacts_in_chain}`
        : ""
    }`,
    `phone ${indexLabel(chaining.current_phone_index_attempted)}${
      chaining.total_phones_in_current_contact
        ? `/${chaining.total_phones_in_current_contact}`
        : ""
    }`,
  ]

  if (chaining.current_phone_number_type_id_attempted) {
    parts.push(chaining.current_phone_number_type_id_attempted)
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-input/20 px-2 py-1.5 text-xs">
      <PhoneForwardedIcon className="size-3.5 text-muted-foreground" />
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {index ? <span className="text-muted-foreground">/</span> : null}
          <span className="font-mono">{part}</span>
        </React.Fragment>
      ))}
      {chaining.current_contact_id_attempted ? (
        <SensitiveValue
          value={chaining.current_contact_id_attempted}
          reveal={revealSensitive}
          kind="guid"
          className="text-muted-foreground"
        />
      ) : null}
      {chaining.total_eligible_phones_in_chain !== null ? (
        <span className="text-muted-foreground">
          {chaining.total_eligible_phones_in_chain} eligible in chain
        </span>
      ) : null}
      {chaining.is_chain_exhausted ? (
        <Badge
          variant="outline"
          className="border-warning/35 bg-warning/10 text-warning"
        >
          chain exhausted
        </Badge>
      ) : null}
      {chaining.are_loops_exhausted ? (
        <Badge
          variant="outline"
          className="border-warning/35 bg-warning/10 text-warning"
        >
          loops exhausted
        </Badge>
      ) : null}
      {chaining.last_delivery_result ? (
        <StatusBadge value={chaining.last_delivery_result} />
      ) : null}
    </div>
  )
}

function DeliveryAttempts({
  deliveries,
}: {
  deliveries: DeliveryTaskDelivery[]
}) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">
        Attempts
      </span>
      <div className="grid gap-1">
        {deliveries.map((delivery, index) => (
          <div
            key={delivery.id ?? index}
            className="flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5 text-xs"
          >
            <span className="text-muted-foreground">#{index + 1}</span>
            <StatusBadge value={delivery.status ?? "unknown"} />
            {delivery.result ? <StatusBadge value={delivery.result} /> : null}
            <SipBadge delivery={delivery} />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * The SIP code is what the simulator's ACS behavior produced, so it is the
 * ground truth for the assertion matrix.
 */
function SipBadge({ delivery }: { delivery: DeliveryTaskDelivery }) {
  if (delivery.sip_code === null && !delivery.sip_message) return null

  return (
    <span
      className="flex min-w-0 items-center gap-1.5"
      title={delivery.sip_message ?? undefined}
    >
      {delivery.sip_code === null ? null : (
        <Badge
          variant="outline"
          className={cn("font-mono", sipToneClass(delivery.sip_code))}
        >
          SIP {delivery.sip_code}
        </Badge>
      )}
      {delivery.sip_message ? (
        <span className="truncate text-muted-foreground">
          {delivery.sip_message}
        </span>
      ) : null}
    </span>
  )
}

function sipToneClass(sipCode: number): string {
  if (sipCode >= 200 && sipCode < 300) return statusToneClass("complete")
  if (sipCode >= 500) return statusToneClass("error")
  return statusToneClass("busy")
}

function Detail({
  label,
  icon,
  children,
}: {
  label: string
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </div>
  )
}

function PanelNotice({
  tone,
  text,
}: {
  tone: "warning" | "destructive"
  text: string
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 border-b px-4 py-3 text-sm",
        tone === "warning"
          ? "border-warning/30 bg-warning/10 text-warning"
          : "border-destructive/30 bg-destructive/10 text-destructive"
      )}
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
      <span>{text}</span>
    </div>
  )
}

function indexLabel(value: number | null): string {
  // The service reports zero-based indexes; testers read them one-based.
  return value === null ? "?" : String(value + 1)
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "-"
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? value : new Date(parsed).toLocaleTimeString()
}
