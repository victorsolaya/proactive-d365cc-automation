import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  cancelDeliveryTask,
  createOperation,
  createProactiveDelivery,
  deliveryTaskFromExpando,
  getDeliveryTask,
  isTerminalTaskStatus,
  resetDeliveryTaskProbeCache,
} from "./ccaas.server"
import { resetConfigCache } from "./config.server"
import { resetDataverseClientCache } from "./dataverse-client.server"

const taskId = "68b36193-49cc-4749-8118-433a0e8c4b9a"

type FetchCall = {
  url: string
  method: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

let calls: FetchCall[] = []

/**
 * Queue of responses consumed in order. Anything not queued answers 200 with
 * an empty OData collection.
 */
let responses: Array<{ status: number; payload?: unknown }> = []

beforeEach(() => {
  calls = []
  responses = []
  resetConfigCache()
  resetDataverseClientCache()
  resetDeliveryTaskProbeCache()

  vi.stubEnv("DATAVERSE_URL", "https://org.crm4.dynamics.com")
  vi.stubEnv("DATAVERSE_TENANT_ID", "tenant")
  vi.stubEnv("DATAVERSE_CLIENT_ID", "client")
  vi.stubEnv("DATAVERSE_CLIENT_SECRET", "secret")

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)

      if (url.includes("login.microsoftonline.com")) {
        return jsonResponse(200, { access_token: "token", expires_in: 3600 })
      }

      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
        headers: (init?.headers ?? {}) as Record<string, string>,
      })

      const next = responses.shift()
      return jsonResponse(next?.status ?? 200, next?.payload ?? { value: [] })
    })
  )
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function jsonResponse(status: number, payload: unknown): Response {
  // 204 must carry no body, otherwise the Response constructor throws.
  return new Response(status === 204 ? null : JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

describe("CCaaS request shapes", () => {
  it("sends CreateProactiveDelivery with contacts as a JSON string", async () => {
    responses.push({
      status: 200,
      payload: { DeliveryId: "delivery-1", DeliveryTaskId: taskId },
    })

    const result = await createProactiveDelivery({
      configId: "{6da5cb99-c060-f111-ab0c-70a8a5afa55c}",
      requestId: "895f304d-4eec-4f7e-8bc1-2d6317dae469",
      contacts: [
        {
          uniqueIdentifier: "428777f8-2705-4787-893b-1fb2834edf29",
          firstName: "Ada",
          lastName: "Lovelace",
          mobilePhoneNumber: "+4570726794",
        },
      ],
    })

    expect(result.DeliveryTaskId).toBe(taskId)
    expect(calls[0].method).toBe("POST")
    expect(calls[0].url).toBe(
      "https://org.crm4.dynamics.com/api/data/v9.2/CCaaS_CreateProactiveDelivery"
    )
    // Braces are stripped and the contact array is serialized, per the docs.
    expect(calls[0].body).toMatchObject({
      ApiVersion: "1.0",
      ProactiveEngagementConfigId: "6da5cb99-c060-f111-ab0c-70a8a5afa55c",
    })
    expect(JSON.parse(String(calls[0].body?.Contacts))).toHaveLength(1)
  })

  it("rejects more contacts than the contact chaining limit", async () => {
    const contacts = Array.from({ length: 6 }, (_unused, index) => ({
      uniqueIdentifier: `contact-${index}`,
      firstName: "A",
      lastName: "B",
      mobilePhoneNumber: "+4570726794",
    }))

    await expect(
      createProactiveDelivery({ configId: taskId, contacts })
    ).rejects.toThrow(/at most 5 contacts/)
    expect(calls).toHaveLength(0)
  })

  it("calls GetDeliveryTasks with an unquoted GUID first", async () => {
    responses.push({
      status: 200,
      payload: { value: [{ deliveryTaskId: taskId, status: "Pending" }] },
    })

    const snapshot = await getDeliveryTask(taskId)

    expect(snapshot?.delivery_task_id).toBe(taskId)
    expect(calls[0].url).toBe(
      `https://org.crm4.dynamics.com/api/data/v9.2/CCaaS_GetDeliveryTasks(DeliveryTaskId=${taskId})`
    )
  })

  it("retries GetDeliveryTasks with a quoted GUID when the bare form is rejected", async () => {
    responses.push({
      status: 400,
      payload: { error: { message: "bad param" } },
    })
    responses.push({
      status: 200,
      payload: { value: [{ deliveryTaskId: taskId, status: "Complete" }] },
    })

    const snapshot = await getDeliveryTask(taskId)

    expect(snapshot?.status).toBe("Complete")
    expect(calls).toHaveLength(2)
    expect(calls[1].url).toContain(`DeliveryTaskId='${taskId}'`)
  })

  it("does not probe variants when the caller lacks permission", async () => {
    responses.push({
      status: 403,
      payload: { error: { message: "Requires the Omnichannel agent role." } },
    })

    await expect(getDeliveryTask(taskId)).rejects.toThrow(/403/)
    // A 403 is not a shape problem, so no second variant is attempted.
    expect(calls).toHaveLength(1)
  })

  it("rejects a task id that is not a GUID before calling Dataverse", async () => {
    await expect(getDeliveryTask("not-a-guid")).rejects.toThrow(
      /not a valid task id/
    )
    expect(calls).toHaveLength(0)
  })

  it("sends CancelDeliveryTask and CreateOperation payloads", async () => {
    responses.push({ status: 204 })
    responses.push({ status: 204 })

    await cancelDeliveryTask(taskId)
    await createOperation({ operation: "Suspend", configId: taskId })

    expect(calls[0].url).toContain("CCaaS_CancelDeliveryTask")
    expect(calls[0].body).toEqual({ ApiVersion: "1.0", DeliveryTaskId: taskId })
    expect(calls[1].url).toContain("CCaaS_CreateOperation")
    expect(calls[1].body).toEqual({
      ApiVersion: "1.0",
      Operation: "Suspend",
      ProactiveEngagementConfigId: taskId,
    })
  })

  it("requires a config id or delivery id for CreateOperation", async () => {
    await expect(createOperation({ operation: "Resume" })).rejects.toThrow(
      /config id or a delivery id/
    )
  })

  it("retries a 429 and honours the queued success", async () => {
    responses.push({
      status: 429,
      payload: { error: { message: "throttled" } },
    })
    responses.push({
      status: 200,
      payload: { value: [{ deliveryTaskId: taskId, status: "Pending" }] },
    })

    const snapshot = await getDeliveryTask(taskId)

    expect(snapshot?.status).toBe("Pending")
    expect(calls).toHaveLength(2)
  })
})

describe("deliveryTaskFromExpando", () => {
  it("maps the documented sample response, including sip fields", () => {
    const snapshot = deliveryTaskFromExpando({
      deliveryTaskId: taskId,
      organizationId: "cc9d14e1-1860-f111-ab00-70a8a59ac3af",
      status: "Expired",
      retryCount: 1,
      maxRetryCount: 1,
      whenCreated: "2026-06-05T11:57:26.778Z",
      nextScheduledTime: "2026-06-05T11:57:26.778Z",
      lastAttemptedTime: "2026-06-05T11:57:26.778Z",
      fallbackAttempted: false,
      channelType: "Voice",
      proactiveEngagementConfigId: "6da5cb99-c060-f111-ab0c-70a8a5afa55c",
      expirationDate: "2026-06-06T11:57:21.892Z",
      reattemptDelay: 2,
      reattemptSettings: [192360001],
      contactIds: ["428777f8-2705-4787-893b-1fb2834edf29"],
      requestId: "895f304d-4eec-4f7e-8bc1-2d6317dae469",
      customerReached: false,
      callbackAttemptCount: 0,
      contactChainingStatus: {
        currentLoopNumber: 1,
        currentContactIndexAttempted: 0,
        currentContactIdAttempted: "428777f8-2705-4787-893b-1fb2834edf29",
        currentPhoneIndexAttempted: 0,
        currentPhoneNumberTypeIdAttempted: "MobilePhoneNumber",
        totalContactsInChain: 1,
        totalPhonesInCurrentContact: 2,
        totalPhonesInChain: 2,
        totalEligiblePhonesInChain: 2,
        totalEligiblePhonesInCurrentContact: 2,
        areLoopsExhausted: false,
        isChainExhausted: false,
        seqNo: 1,
        lastDeliveryResult: "Expired",
      },
      deliveries: [
        {
          id: "7bd0cb65-ee3e-418b-9ab6-b06bd2ffe174",
          status: "Complete",
          result: "CallEnded",
          sipCode: 200,
          sipMessage:
            "Call ended successfully by local participant. DiagCode: 0#0.@",
        },
      ],
    })

    expect(snapshot.retry_count).toBe(1)
    expect(snapshot.reattempt_settings).toEqual([192360001])
    expect(snapshot.contact_ids).toEqual([
      "428777f8-2705-4787-893b-1fb2834edf29",
    ])
    expect(
      snapshot.contact_chaining_status?.current_phone_number_type_id_attempted
    ).toBe("MobilePhoneNumber")
    expect(snapshot.deliveries[0]).toEqual({
      id: "7bd0cb65-ee3e-418b-9ab6-b06bd2ffe174",
      status: "Complete",
      result: "CallEnded",
      sip_code: 200,
      sip_message:
        "Call ended successfully by local participant. DiagCode: 0#0.@",
    })
  })

  it("tolerates a missing chaining status and empty collections", () => {
    const snapshot = deliveryTaskFromExpando({ deliveryTaskId: taskId })

    expect(snapshot.contact_chaining_status).toBeNull()
    expect(snapshot.deliveries).toEqual([])
    expect(snapshot.reattempt_settings).toEqual([])
    expect(snapshot.retry_count).toBeNull()
  })
})

describe("isTerminalTaskStatus", () => {
  it.each(["Complete", "Expired", "Cancelled", "Error", "canceled"])(
    "treats %s as terminal",
    (status) => {
      expect(isTerminalTaskStatus(status)).toBe(true)
    }
  )

  it.each(["Pending", "InProcess", null])("keeps polling for %s", (status) => {
    expect(isTerminalTaskStatus(status)).toBe(false)
  })
})
