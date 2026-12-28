import type {
  DeliveryTaskDelivery,
  DeliveryTimeline,
  ReachabilityStatus,
  TrackedDeliveryTask,
} from "./types"

/**
 * The documented proactive engagement outcome model, kept as data so the
 * assertion matrix and the reachability behaviors stay in sync with it.
 *
 * Pure logic with no server dependencies: the server uses it to describe
 * behaviors and the monitor uses it to build the assertion matrix.
 *
 * Docs: https://learn.microsoft.com/en-us/dynamics365/contact-center/administer/proactive-engagement-outcomes
 */

export const proactiveResults = [
  "LiveAnswer",
  "AnsweringMachine",
  "AnsweringMachineHangup",
  "Undetermined",
  "NotAHandset",
  "BotFailed",
  "CallEnded",
  "Busy",
  "NoAnswer",
  "InvalidAddress",
  "CallFailed",
  "NonRetriableError",
  "Terminated",
  "Unknown",
  "Cancelled",
  "Expired",
  "Error",
] as const

export type ProactiveResult = (typeof proactiveResults)[number]

/** SIP codes documented for each result. Results with no code are omitted. */
const sipCodesByResult: Partial<Record<ProactiveResult, number[]>> = {
  Busy: [486, 600],
  NoAnswer: [603, 607],
  InvalidAddress: [404, 410, 484, 485, 604],
  CallFailed: [408, 480, 487, 500, 502, 503, 504],
  NonRetriableError: [401, 405, 407, 415, 488, 501, 505],
}

const resultBySipCode = new Map<number, ProactiveResult>(
  Object.entries(sipCodesByResult).flatMap(([result, codes]) =>
    codes.map(
      (code) => [code, result as ProactiveResult] as [number, ProactiveResult]
    )
  )
)

export function sipCodesForResult(result: ProactiveResult): number[] {
  return sipCodesByResult[result] ?? []
}

/** Null when the code is outside the documented table. */
export function resultForSipCode(sipCode: number): ProactiveResult | null {
  return resultBySipCode.get(sipCode) ?? null
}

export function isDocumentedSipCode(sipCode: number): boolean {
  return resultBySipCode.has(sipCode)
}

/**
 * What each simulator reachability behavior is expected to produce in
 * Dynamics 365. Several entries accept more than one result because the
 * outcome depends on how the engagement is configured (AI-led vs
 * representative-led, answering machine detection on or off).
 */
export type OutcomeExpectation = {
  /** Human-readable description of what the simulator does to the call. */
  behavior: string
  expectedResults: ProactiveResult[]
  /** Empty when the outcome carries no SIP code. */
  expectedSipCodes: number[]
  /** Set when the behavior is known not to produce the intuitive outcome. */
  caveat?: string
}

export const outcomeExpectations: Record<
  ReachabilityStatus,
  OutcomeExpectation | null
> = {
  reachable: {
    behavior: "Answers and speaks the configured scenario",
    expectedResults: ["LiveAnswer", "CallEnded", "Undetermined"],
    expectedSipCodes: [],
  },
  busy: {
    behavior: "rejectCall with reason busy",
    expectedResults: ["Busy"],
    expectedSipCodes: sipCodesForResult("Busy"),
  },
  no_answer: {
    behavior: "Leaves the call ringing without answering or rejecting",
    expectedResults: ["CallFailed"],
    expectedSipCodes: sipCodesForResult("CallFailed"),
    caveat:
      "A silent ring times out, which Dynamics 365 records as CallFailed (408/480), not NoAnswer. Use the 'decline' status to produce NoAnswer (603).",
  },
  decline: {
    behavior: "rejectCall with reason none, which declines the invite",
    expectedResults: ["NoAnswer"],
    expectedSipCodes: sipCodesForResult("NoAnswer"),
  },
  voicemail: {
    behavior: "Answers and plays a greeting followed by a beep",
    expectedResults: [
      "AnsweringMachine",
      "AnsweringMachineHangup",
      "Undetermined",
    ],
    expectedSipCodes: [],
    caveat:
      "AnsweringMachine outcomes are unavailable in preview dial mode; the representative classifies the call with a disposition code instead.",
  },
  silent: {
    behavior: "Answers and stays silent until hangup",
    expectedResults: ["Undetermined"],
    expectedSipCodes: [],
  },
  sit_tone: {
    behavior: "Answers and plays a Special Information Tone",
    expectedResults: ["NotAHandset"],
    expectedSipCodes: [],
    caveat: "NotAHandset is unavailable in preview dial mode.",
  },
  fax_tone: {
    behavior: "Answers and plays a fax calling tone",
    expectedResults: ["NotAHandset"],
    expectedSipCodes: [],
    caveat: "NotAHandset is unavailable in preview dial mode.",
  },
  answer_then_hangup: {
    behavior: "Answers and hangs up immediately",
    expectedResults: ["CallEnded", "Undetermined", "BotFailed"],
    expectedSipCodes: [],
  },
  disabled: {
    behavior: "rejectCall with reason forbidden",
    expectedResults: [],
    expectedSipCodes: [],
    caveat:
      "Forbidden maps to SIP 403, which the documented outcome table does not list. The observed result is recorded so it can be confirmed against a live environment.",
  },
  unknown: null,
}

export type AssertionVerdict = "pass" | "fail" | "unknown" | "undocumented"

export type OutcomeAssertion = {
  verdict: AssertionVerdict
  behavior: string | null
  expectedResults: ProactiveResult[]
  expectedSipCodes: number[]
  observedResult: string | null
  observedSipCode: number | null
  observedSipMessage: string | null
  /** Result the documented table maps the observed SIP code to. */
  sipImpliedResult: ProactiveResult | null
  reason: string
}

/**
 * Compares what the simulator did against what Dynamics 365 reported for that
 * attempt. `unknown` means there was not enough data to judge, which is kept
 * distinct from `fail` so an incomplete run never reads as a regression.
 */
export function evaluateOutcome({
  reachability,
  observedResult,
  observedSipCode,
  observedSipMessage,
}: {
  reachability: ReachabilityStatus | null
  observedResult: string | null
  observedSipCode: number | null
  observedSipMessage: string | null
}): OutcomeAssertion {
  const expectation = reachability ? outcomeExpectations[reachability] : null
  const sipImpliedResult =
    observedSipCode === null ? null : resultForSipCode(observedSipCode)

  const base = {
    behavior: expectation?.behavior ?? null,
    expectedResults: expectation?.expectedResults ?? [],
    expectedSipCodes: expectation?.expectedSipCodes ?? [],
    observedResult,
    observedSipCode,
    observedSipMessage,
    sipImpliedResult,
  }

  if (!reachability || !expectation) {
    return {
      ...base,
      verdict: "unknown",
      reason: reachability
        ? `No expected outcome is defined for reachability '${reachability}'.`
        : "The simulator attempt for this delivery could not be identified.",
    }
  }

  if (!observedResult && observedSipCode === null) {
    return {
      ...base,
      verdict: "unknown",
      reason: "Dynamics 365 has not reported a result for this attempt yet.",
    }
  }

  if (observedSipCode !== null && !isDocumentedSipCode(observedSipCode)) {
    return {
      ...base,
      verdict: "undocumented",
      reason: `SIP ${observedSipCode} is not in the documented outcome table. Observed result: ${observedResult ?? "none"}.`,
    }
  }

  if (!expectation.expectedResults.length) {
    return {
      ...base,
      verdict: "undocumented",
      reason:
        expectation.caveat ??
        `No documented outcome is expected for '${reachability}'.`,
    }
  }

  const resultMatches = Boolean(
    observedResult &&
    expectation.expectedResults.some(
      (expected) => expected.toLowerCase() === observedResult.toLowerCase()
    )
  )
  const sipMatches =
    observedSipCode === null ||
    !expectation.expectedSipCodes.length ||
    expectation.expectedSipCodes.includes(observedSipCode)

  if (resultMatches && sipMatches) {
    return { ...base, verdict: "pass", reason: "Matches the expected outcome." }
  }

  return {
    ...base,
    verdict: "fail",
    reason: failureReason(expectation, observedResult, observedSipCode),
  }
}

function failureReason(
  expectation: OutcomeExpectation,
  observedResult: string | null,
  observedSipCode: number | null
): string {
  const expectedList = expectation.expectedResults.join(" or ")
  const sipPart = observedSipCode === null ? "" : ` with SIP ${observedSipCode}`
  const base = `Expected ${expectedList} but Dynamics 365 reported ${observedResult ?? "no result"}${sipPart}.`
  return expectation.caveat ? `${base} ${expectation.caveat}` : base
}

/* -------------------------------------------------------------------------- */
/* Assertion matrix                                                           */
/* -------------------------------------------------------------------------- */

export type OutcomeAssertionRow = {
  key: string
  deliveryTaskId: string
  attemptIndex: number
  deliveryId: string | null
  toNumber: string | null
  contactId: string | null
  scenarioName: string | null
  reachability: ReachabilityStatus | null
  correlation: DeliveryTimeline["correlation"] | null
  assertion: OutcomeAssertion
}

export type OutcomeAssertionSummary = {
  rows: OutcomeAssertionRow[]
  pass: number
  fail: number
  unknown: number
  undocumented: number
}

/**
 * Joins each attempt reported by CCaaS_GetDeliveryTasks to the simulator call
 * that caused it, then judges the reported result against the expected one.
 *
 * The join goes attempt.id -> proactive delivery row -> existing timeline
 * correlation, which reuses the correlationId/phone matching already done
 * server-side instead of guessing again.
 */
export function buildAssertionMatrix(
  tasks: TrackedDeliveryTask[],
  timelines: DeliveryTimeline[]
): OutcomeAssertionSummary {
  const timelinesByDeliveryId = new Map<string, DeliveryTimeline>()
  for (const timeline of timelines) {
    for (const id of [timeline.delivery.delivery_id, timeline.delivery.id]) {
      if (id) timelinesByDeliveryId.set(id.toLowerCase(), timeline)
    }
  }

  const rows: OutcomeAssertionRow[] = []

  for (const task of tasks) {
    const attempts = task.snapshot?.deliveries ?? []

    attempts.forEach((attempt, attemptIndex) => {
      const timeline = attempt.id
        ? timelinesByDeliveryId.get(attempt.id.toLowerCase())
        : undefined
      const call = timeline?.simulator_call ?? null

      rows.push({
        key: `${task.delivery_task_id}:${attempt.id ?? attemptIndex}`,
        deliveryTaskId: task.delivery_task_id,
        attemptIndex,
        deliveryId: attempt.id,
        toNumber: timeline?.to_number ?? null,
        contactId:
          timeline?.contact_id ?? task.snapshot?.contact_ids[0] ?? null,
        scenarioName: call?.scenario_name ?? null,
        reachability: call?.reachability ?? null,
        correlation: timeline?.correlation ?? null,
        assertion: evaluateAttempt(attempt, call?.reachability ?? null),
      })
    })
  }

  return {
    rows,
    pass: countVerdict(rows, "pass"),
    fail: countVerdict(rows, "fail"),
    unknown: countVerdict(rows, "unknown"),
    undocumented: countVerdict(rows, "undocumented"),
  }
}

function evaluateAttempt(
  attempt: DeliveryTaskDelivery,
  reachability: ReachabilityStatus | null
): OutcomeAssertion {
  return evaluateOutcome({
    reachability,
    observedResult: attempt.result ?? attempt.status,
    observedSipCode: attempt.sip_code,
    observedSipMessage: attempt.sip_message,
  })
}

function countVerdict(
  rows: OutcomeAssertionRow[],
  verdict: AssertionVerdict
): number {
  return rows.filter((row) => row.assertion.verdict === verdict).length
}
