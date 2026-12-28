import { describe, expect, it } from "vitest"

import {
  buildAssertionMatrix,
  evaluateOutcome,
  outcomeExpectations,
  resultForSipCode,
} from "./outcomes"
import { reachabilityStatuses } from "./types"
import type {
  ActiveCall,
  DeliveryTaskDelivery,
  DeliveryTimeline,
  ProactiveDelivery,
  ReachabilityStatus,
  TrackedDeliveryTask,
} from "./types"

describe("SIP outcome table", () => {
  it.each([
    [486, "Busy"],
    [600, "Busy"],
    [603, "NoAnswer"],
    [607, "NoAnswer"],
    [404, "InvalidAddress"],
    [480, "CallFailed"],
    [501, "NonRetriableError"],
  ])("maps SIP %i to %s", (sipCode, expected) => {
    expect(resultForSipCode(sipCode)).toBe(expected)
  })

  it("reports 403 as undocumented, which is what the disabled behavior emits", () => {
    expect(resultForSipCode(403)).toBeNull()
  })

  it("defines an expectation for every reachability status except unknown", () => {
    for (const status of reachabilityStatuses) {
      const expectation = outcomeExpectations[status]
      if (status === "unknown") {
        expect(expectation).toBeNull()
        continue
      }
      expect(expectation).not.toBeNull()
      expect(expectation?.behavior).toBeTruthy()
    }
  })
})

describe("evaluateOutcome", () => {
  it("passes when a busy behavior reports Busy with SIP 486", () => {
    const assertion = evaluateOutcome({
      reachability: "busy",
      observedResult: "Busy",
      observedSipCode: 486,
      observedSipMessage: "Busy Here",
    })

    expect(assertion.verdict).toBe("pass")
    expect(assertion.sipImpliedResult).toBe("Busy")
  })

  it("passes when a decline behavior reports NoAnswer with SIP 603", () => {
    const assertion = evaluateOutcome({
      reachability: "decline",
      observedResult: "NoAnswer",
      observedSipCode: 603,
      observedSipMessage: "Decline",
    })

    expect(assertion.verdict).toBe("pass")
  })

  it("fails when a decline behavior reports the ring-timeout outcome instead", () => {
    const assertion = evaluateOutcome({
      reachability: "decline",
      observedResult: "CallFailed",
      observedSipCode: 480,
      observedSipMessage: "Temporarily Unavailable",
    })

    expect(assertion.verdict).toBe("fail")
    expect(assertion.reason).toContain("Expected NoAnswer")
  })

  it("passes no_answer against CallFailed, which is what a silent ring produces", () => {
    const assertion = evaluateOutcome({
      reachability: "no_answer",
      observedResult: "CallFailed",
      observedSipCode: 408,
      observedSipMessage: "Request Timeout",
    })

    // The caveat is the whole point of the decline behavior existing.
    expect(assertion.verdict).toBe("pass")
    expect(outcomeExpectations.no_answer?.caveat).toContain("decline")
  })

  it("returns unknown when the simulator attempt could not be identified", () => {
    const assertion = evaluateOutcome({
      reachability: null,
      observedResult: "Busy",
      observedSipCode: 486,
      observedSipMessage: null,
    })

    expect(assertion.verdict).toBe("unknown")
  })

  it("returns unknown while Dynamics 365 has not reported anything", () => {
    const assertion = evaluateOutcome({
      reachability: "busy",
      observedResult: null,
      observedSipCode: null,
      observedSipMessage: null,
    })

    expect(assertion.verdict).toBe("unknown")
  })

  it("flags a SIP code outside the documented table as undocumented", () => {
    const assertion = evaluateOutcome({
      reachability: "disabled",
      observedResult: "Unknown",
      observedSipCode: 403,
      observedSipMessage: "Forbidden",
    })

    expect(assertion.verdict).toBe("undocumented")
    expect(assertion.reason).toContain("403")
  })
})

describe("buildAssertionMatrix", () => {
  it("joins task attempts to timelines through the delivery id", () => {
    const summary = buildAssertionMatrix(
      [
        task([
          attempt({
            id: "delivery-busy",
            result: "Busy",
            sip_code: 486,
          }),
          attempt({
            id: "delivery-decline",
            result: "CallFailed",
            sip_code: 480,
          }),
        ]),
      ],
      [
        timeline("delivery-busy", "+491234000001", "busy"),
        timeline("delivery-decline", "+491234000002", "decline"),
      ]
    )

    expect(summary.rows).toHaveLength(2)
    expect(summary.pass).toBe(1)
    expect(summary.fail).toBe(1)
    expect(summary.rows[0]).toMatchObject({
      reachability: "busy",
      toNumber: "+491234000001",
      correlation: "correlation_id",
    })
  })

  it("marks attempts with no matching delivery row as unknown", () => {
    const summary = buildAssertionMatrix(
      [
        task([
          attempt({ id: "delivery-missing", result: "Busy", sip_code: 486 }),
        ]),
      ],
      []
    )

    expect(summary.unknown).toBe(1)
    expect(summary.rows[0].reachability).toBeNull()
  })

  it("returns an empty summary when no task has a snapshot yet", () => {
    const summary = buildAssertionMatrix(
      [{ ...task([]), snapshot: null }],
      [timeline("delivery-1", "+491234000001", "busy")]
    )

    expect(summary.rows).toEqual([])
    expect(summary.pass).toBe(0)
  })
})

function attempt(
  overrides: Partial<DeliveryTaskDelivery>
): DeliveryTaskDelivery {
  return {
    id: null,
    status: "Complete",
    result: null,
    sip_code: null,
    sip_message: null,
    ...overrides,
  }
}

function task(deliveries: DeliveryTaskDelivery[]): TrackedDeliveryTask {
  return {
    delivery_task_id: "68b36193-49cc-4749-8118-433a0e8c4b9a",
    request_id: null,
    config_id: null,
    contact_ids: [],
    tracked_at: "2026-06-05T11:57:26.778Z",
    last_polled_at: null,
    poll_error: null,
    snapshot: {
      delivery_task_id: "68b36193-49cc-4749-8118-433a0e8c4b9a",
      organization_id: null,
      status: "Complete",
      retry_count: 1,
      max_retry_count: 2,
      when_created: null,
      next_scheduled_time: null,
      last_attempted_time: null,
      fallback_attempted: null,
      channel_type: "Voice",
      proactive_engagement_config_id: null,
      expiration_date: null,
      reattempt_delay: null,
      reattempt_settings: [],
      contact_ids: [],
      request_id: null,
      customer_reached: null,
      callback_attempt_count: null,
      contact_chaining_status: null,
      deliveries,
    },
  }
}

function timeline(
  deliveryId: string,
  toNumber: string,
  reachability: ReachabilityStatus
): DeliveryTimeline {
  return {
    id: `row-${deliveryId}`,
    correlation: "correlation_id",
    to_number: toNumber,
    contact_id: "contact-1",
    delivery: {
      ...emptyDelivery,
      id: `row-${deliveryId}`,
      delivery_id: deliveryId,
    },
    simulator_call: { ...emptyCall, to_number: toNumber, reachability },
    simulator_events: [],
  }
}

const emptyDelivery: ProactiveDelivery = {
  id: "row",
  delivery_id: null,
  tracking_id: null,
  call_id: null,
  proactive_engagement_config_id: null,
  channel: null,
  dial_mode_type: null,
  to_address: null,
  from_address: null,
  engagement_type: null,
  speech_detected: null,
  status: null,
  state: null,
  result: null,
  disposition_codes: null,
  contact_id: null,
  conversation_id: null,
  batch_id: null,
  queue_id: null,
  country: null,
  postal_code: null,
  sequence_number: null,
  ttl_in_seconds: null,
  version_number: null,
  start_date: null,
  end_date: null,
  result_date: null,
  created_on: null,
  modified_on: null,
  call_record: null,
  contact_record: null,
}

const emptyCall: ActiveCall = {
  server_call_id: null,
  call_connection_id: null,
  correlation_id: null,
  operation_context: "ccsim:test:1",
  from_number: null,
  to_number: null,
  scenario_name: "instant-answer",
  reachability: null,
  state: "connected",
  current_action: null,
  incoming_call_time: "2026-06-05T11:57:26.778Z",
  answer_time: null,
  call_connected_time: null,
  play_started_time: null,
  play_completed_time: null,
  hangup_time: null,
  call_disconnected_time: null,
  result: null,
  error: null,
}
