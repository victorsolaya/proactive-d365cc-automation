import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resetConfigCache } from "./config.server"
import {
  HttpError,
  requireMonitorAccess,
  requireWebhookAccess,
} from "./security.server"
import { jsonError, readWebhookJson } from "./web-response.server"

beforeEach(() => {
  resetConfigCache()
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetConfigCache()
})

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://sim.example.com/api/callbacks", {
    method: "POST",
    headers,
  })
}

describe("requireMonitorAccess", () => {
  it("allows everything when no monitor key is configured", () => {
    vi.stubEnv("MONITOR_API_KEY", "")
    resetConfigCache()

    expect(() => requireMonitorAccess(request())).not.toThrow()
  })

  it("accepts the key from either the header or a bearer token", () => {
    vi.stubEnv("MONITOR_API_KEY", "s3cret")
    resetConfigCache()

    expect(() =>
      requireMonitorAccess(request({ "x-monitor-api-key": "s3cret" }))
    ).not.toThrow()
    expect(() =>
      requireMonitorAccess(request({ authorization: "Bearer s3cret" }))
    ).not.toThrow()
  })

  it("rejects a wrong or absent key with 401", () => {
    vi.stubEnv("MONITOR_API_KEY", "s3cret")
    resetConfigCache()

    // A different length must not throw inside the constant-time compare.
    const cases: Array<Record<string, string>> = [
      {},
      { "x-monitor-api-key": "wrong" },
      { "x-monitor-api-key": "s3cret-longer" },
    ]
    for (const headers of cases) {
      expect(() => requireMonitorAccess(request(headers))).toThrow(HttpError)
    }
  })
})

describe("requireWebhookAccess", () => {
  it("is open when no shared secret is configured", () => {
    vi.stubEnv("WEBHOOK_SHARED_SECRET", "")
    resetConfigCache()

    expect(() => requireWebhookAccess(request())).not.toThrow()
  })

  it("requires the matching x-webhook-secret header once set", () => {
    vi.stubEnv("WEBHOOK_SHARED_SECRET", "hook")
    resetConfigCache()

    expect(() =>
      requireWebhookAccess(request({ "x-webhook-secret": "hook" }))
    ).not.toThrow()
    expect(() =>
      requireWebhookAccess(request({ "x-webhook-secret": "nope" }))
    ).toThrow(/shared secret/)
  })
})

describe("readWebhookJson", () => {
  it("parses a JSON body", async () => {
    const payload = await readWebhookJson(
      new Request("https://sim.example.com/api/callbacks", {
        method: "POST",
        body: JSON.stringify([{ id: "1" }]),
      })
    )

    expect(payload).toEqual([{ id: "1" }])
  })

  it("reports malformed JSON as 400 instead of a server fault", async () => {
    const failing = readWebhookJson(
      new Request("https://sim.example.com/api/callbacks", {
        method: "POST",
        body: "{not json",
      })
    )

    await expect(failing).rejects.toThrow(/not valid JSON/)
    await expect(
      failing.catch((error) => jsonError(error).status)
    ).resolves.toBe(400)
  })

  it("rejects an oversized declared body with 413", async () => {
    const failing = readWebhookJson(
      new Request("https://sim.example.com/api/callbacks", {
        method: "POST",
        headers: { "content-length": String(2 * 1_048_576) },
        body: "[]",
      })
    )

    await expect(
      failing.catch((error) => jsonError(error).status)
    ).resolves.toBe(413)
  })
})
