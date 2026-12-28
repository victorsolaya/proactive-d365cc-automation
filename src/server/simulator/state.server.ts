import type { ActiveCall, CallEvent } from "@/features/simulator/types"

import { getSettings } from "./config.server"

type FindCallInput = {
  operationContext?: string | null
  callConnectionId?: string | null
  serverCallId?: string | null
  correlationId?: string | null
}

/** Call states that mean nothing more will happen on the call. */
const finishedStates = [
  "busy",
  "declined",
  "disabled",
  "disconnected",
  "failed",
  "no_answer",
]

/** Event ids kept for dedupe. Event Grid delivers at least once. */
const maxSeenEventIds = 5000

export class SimulatorState {
  private callsByOperation = new Map<string, ActiveCall>()
  private operationByConnection = new Map<string, string>()
  private operationByServerCall = new Map<string, string>()
  private operationByCorrelation = new Map<string, string>()
  private events: CallEvent[] = []
  private errors: CallEvent[] = []
  /** Insertion-ordered, so the oldest ids can be evicted first. */
  private seenEventIds = new Set<string>()

  reset(): void {
    this.callsByOperation.clear()
    this.operationByConnection.clear()
    this.operationByServerCall.clear()
    this.operationByCorrelation.clear()
    this.events = []
    this.errors = []
    this.seenEventIds.clear()
  }

  rememberEventId(eventId: string | null | undefined): boolean {
    if (!eventId) return false
    if (this.seenEventIds.has(eventId)) return true

    this.seenEventIds.add(eventId)
    if (this.seenEventIds.size > maxSeenEventIds) {
      const oldest = this.seenEventIds.values().next()
      if (!oldest.done) this.seenEventIds.delete(oldest.value)
    }
    return false
  }

  upsertCall(call: ActiveCall): ActiveCall {
    this.pruneFinishedCalls()

    this.callsByOperation.set(call.operation_context, call)
    if (call.call_connection_id) {
      this.operationByConnection.set(
        call.call_connection_id,
        call.operation_context
      )
    }
    if (call.server_call_id) {
      this.operationByServerCall.set(
        call.server_call_id,
        call.operation_context
      )
    }
    if (call.correlation_id) {
      this.operationByCorrelation.set(
        call.correlation_id,
        call.operation_context
      )
    }
    return call
  }

  findCall(input: FindCallInput): ActiveCall | null {
    const operation =
      (input.operationContext &&
        this.callsByOperation.has(input.operationContext) &&
        input.operationContext) ||
      (input.callConnectionId &&
        this.operationByConnection.get(input.callConnectionId)) ||
      (input.serverCallId &&
        this.operationByServerCall.get(input.serverCallId)) ||
      (input.correlationId &&
        this.operationByCorrelation.get(input.correlationId)) ||
      null

    return operation ? (this.callsByOperation.get(operation) ?? null) : null
  }

  addEvent(event: CallEvent): void {
    const limit = getSettings().recentEventLimit
    this.events = [event, ...this.events].slice(0, limit)
    if (event.error) {
      this.errors = [event, ...this.errors].slice(0, limit)
    }
  }

  activeCalls(): ActiveCall[] {
    return this.snapshotCalls().filter(
      (call) => !finishedStates.includes(call.state)
    )
  }

  recentCalls(): ActiveCall[] {
    const limit = getSettings().recentEventLimit
    return this.snapshotCalls()
      .sort(
        (left, right) =>
          Date.parse(right.incoming_call_time) -
          Date.parse(left.incoming_call_time)
      )
      .slice(0, limit)
  }

  /**
   * Calls are mutated in place while they run, so callers get copies. Without
   * this a response payload could change under the consumer mid-serialization.
   */
  private snapshotCalls(): ActiveCall[] {
    return Array.from(this.callsByOperation.values()).map((call) => ({
      ...call,
    }))
  }

  /**
   * Drops finished calls once they age past CALL_STATE_TTL_MS. Without this the
   * maps grow by one entry per call for the lifetime of the process.
   */
  private pruneFinishedCalls(): void {
    const { callStateTtlMs } = getSettings()
    if (!callStateTtlMs) return

    const cutoff = Date.now() - callStateTtlMs

    for (const [operation, call] of this.callsByOperation) {
      if (!finishedStates.includes(call.state)) continue

      const startedAt = Date.parse(call.incoming_call_time)
      if (Number.isNaN(startedAt) || startedAt >= cutoff) continue

      this.callsByOperation.delete(operation)
      if (call.call_connection_id) {
        this.operationByConnection.delete(call.call_connection_id)
      }
      if (call.server_call_id) {
        this.operationByServerCall.delete(call.server_call_id)
      }
      if (call.correlation_id) {
        this.operationByCorrelation.delete(call.correlation_id)
      }
    }
  }

  /**
   * Calls stuck in a transient state past the timeout, e.g. an answered call
   * whose CallConnected callback never arrived.
   */
  stalledCalls(timeoutMs: number): ActiveCall[] {
    const cutoff = Date.now() - timeoutMs

    return Array.from(this.callsByOperation.values()).filter((call) => {
      if (finishedStates.includes(call.state)) return false
      const startedAt = Date.parse(call.incoming_call_time)
      return !Number.isNaN(startedAt) && startedAt < cutoff
    })
  }

  recentEvents(): CallEvent[] {
    return this.events
  }

  recentErrors(): CallEvent[] {
    return this.errors
  }
}

export const simulatorState = new SimulatorState()

export function utcNow(): string {
  return new Date().toISOString()
}

export function callEvent(
  input: Omit<CallEvent, "occurred_at" | "raw"> & { raw?: string | null }
): CallEvent {
  return {
    ...input,
    occurred_at: utcNow(),
    raw: input.raw ?? null,
  }
}
