import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ActiveCall } from "@/features/simulator/types"

import { resetConfigCache } from "./config.server"
import { SimulatorState } from "./state.server"

let state: SimulatorState

beforeEach(() => {
  resetConfigCache()
  state = new SimulatorState()
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetConfigCache()
})

describe("findCall", () => {
  it("resolves by operation context, connection id, server call id and correlation id", () => {
    state.upsertCall(
      call({
        operation_context: "ccsim:a:1",
        call_connection_id: "connection-1",
        server_call_id: "server-1",
        correlation_id: "correlation-1",
      })
    )

    expect(
      state.findCall({ operationContext: "ccsim:a:1" })?.operation_context
    ).toBe("ccsim:a:1")
    expect(state.findCall({ callConnectionId: "connection-1" })).not.toBeNull()
    expect(state.findCall({ serverCallId: "server-1" })).not.toBeNull()
    expect(state.findCall({ correlationId: "correlation-1" })).not.toBeNull()
    expect(state.findCall({ correlationId: "nope" })).toBeNull()
  })

  it("returns the live object so callers can advance the call", () => {
    state.upsertCall(call({ operation_context: "ccsim:a:1" }))

    const found = state.findCall({ operationContext: "ccsim:a:1" })
    if (found) found.state = "connected"

    expect(state.findCall({ operationContext: "ccsim:a:1" })?.state).toBe(
      "connected"
    )
  })
})

describe("activeCalls", () => {
  it("hides finished calls, including declined ones", () => {
    state.upsertCall(call({ operation_context: "a", state: "connected" }))
    state.upsertCall(call({ operation_context: "b", state: "declined" }))
    state.upsertCall(call({ operation_context: "c", state: "busy" }))

    expect(state.activeCalls().map((entry) => entry.operation_context)).toEqual(
      ["a"]
    )
  })

  it("returns copies so a response payload cannot mutate underneath", () => {
    state.upsertCall(call({ operation_context: "a", state: "connected" }))

    const snapshot = state.activeCalls()[0]
    const live = state.findCall({ operationContext: "a" })
    if (live) live.state = "disconnected"

    expect(snapshot.state).toBe("connected")
  })
})

describe("pruning", () => {
  it("drops finished calls older than CALL_STATE_TTL_MS on the next upsert", () => {
    vi.stubEnv("CALL_STATE_TTL_MS", "1000")
    resetConfigCache()

    state.upsertCall(
      call({
        operation_context: "old",
        state: "disconnected",
        correlation_id: "correlation-old",
        incoming_call_time: new Date(Date.now() - 60_000).toISOString(),
      })
    )
    // The sweep runs on upsert, so a second call triggers it.
    state.upsertCall(call({ operation_context: "new", state: "incoming" }))

    expect(state.findCall({ operationContext: "old" })).toBeNull()
    expect(state.findCall({ correlationId: "correlation-old" })).toBeNull()
    expect(state.findCall({ operationContext: "new" })).not.toBeNull()
  })

  it("keeps running calls regardless of age", () => {
    vi.stubEnv("CALL_STATE_TTL_MS", "1000")
    resetConfigCache()

    state.upsertCall(
      call({
        operation_context: "long-running",
        state: "playing",
        incoming_call_time: new Date(Date.now() - 600_000).toISOString(),
      })
    )
    state.upsertCall(call({ operation_context: "new", state: "incoming" }))

    expect(state.findCall({ operationContext: "long-running" })).not.toBeNull()
  })

  it("evicts the oldest seen event ids instead of growing without bound", () => {
    for (let index = 0; index < 5001; index += 1) {
      expect(state.rememberEventId(`event-${index}`)).toBe(false)
    }

    // The first id was evicted, so it is no longer recognized as a duplicate.
    expect(state.rememberEventId("event-0")).toBe(false)
    expect(state.rememberEventId("event-5000")).toBe(true)
  })
})

describe("stalledCalls", () => {
  it("returns running calls that stopped progressing", () => {
    state.upsertCall(
      call({
        operation_context: "stuck",
        state: "answering",
        incoming_call_time: new Date(Date.now() - 10_000).toISOString(),
      })
    )
    state.upsertCall(call({ operation_context: "fresh", state: "answering" }))

    expect(
      state.stalledCalls(5_000).map((entry) => entry.operation_context)
    ).toEqual(["stuck"])
  })

  it("ignores calls that already finished", () => {
    state.upsertCall(
      call({
        operation_context: "done",
        state: "disconnected",
        incoming_call_time: new Date(Date.now() - 10_000).toISOString(),
      })
    )

    expect(state.stalledCalls(5_000)).toEqual([])
  })
})

function call(overrides: Partial<ActiveCall>): ActiveCall {
  return {
    server_call_id: null,
    call_connection_id: null,
    correlation_id: null,
    operation_context: "ccsim:test:1",
    from_number: null,
    to_number: null,
    scenario_name: "instant-answer",
    reachability: null,
    state: "incoming",
    current_action: null,
    incoming_call_time: new Date().toISOString(),
    answer_time: null,
    call_connected_time: null,
    play_started_time: null,
    play_completed_time: null,
    hangup_time: null,
    call_disconnected_time: null,
    result: null,
    error: null,
    ...overrides,
  }
}
