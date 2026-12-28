import { dataverseConfigured, getSettings } from "./config.server"

/**
 * Shared Dataverse Web API transport. Everything that talks to Dataverse -
 * contacts, consent, proactive deliveries and the CCaaS actions - goes through
 * requestDataverse so retries, timeouts and token handling live in one place.
 */

export class DataverseHttpError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly detail: string
  ) {
    super(
      `Dataverse request failed: ${status} ${statusText}${detail ? ` - ${detail}` : ""}`
    )
    this.name = "DataverseHttpError"
  }
}

export const dataverseApiPath = "/api/data/v9.2"

type TokenCache = {
  token: string
  expiresAt: number
}

let tokenCache: TokenCache | null = null
let tokenRequest: Promise<string> | null = null
const entitySetNameCache = new Map<string, string>()

const retryableStatuses = new Set([429, 500, 502, 503, 504])
const maxAttempts = 3

export function resetDataverseClientCache(): void {
  tokenCache = null
  tokenRequest = null
  entitySetNameCache.clear()
}

export async function requestDataverse<T>(
  method: string,
  path: string,
  jsonPayload?: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<T> {
  const settings = getSettings()
  const baseUrl = settings.dataverseUrl?.replace(/\/+$/, "")
  if (!baseUrl) throw new Error("Dataverse URL is not configured.")

  const url = path.startsWith("http") ? path : `${baseUrl}${path}`
  let lastError: unknown = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await sendRequest<T>(url, method, jsonPayload, extraHeaders)
    } catch (error) {
      lastError = error
      const retryAfterMs = retryDelayMs(error, attempt)
      if (retryAfterMs === null || attempt === maxAttempts) throw error
      await delay(retryAfterMs)
    }
  }

  throw lastError
}

async function sendRequest<T>(
  url: string,
  method: string,
  jsonPayload: Record<string, unknown> | undefined,
  extraHeaders: Record<string, string>
): Promise<T> {
  const { dataverseRequestTimeoutMs } = getSettings()
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${await token()}`,
      Accept: "application/json",
      "OData-MaxVersion": "4.0",
      "OData-Version": "4.0",
      ...(jsonPayload ? { "Content-Type": "application/json" } : {}),
      ...extraHeaders,
    },
    body: jsonPayload ? JSON.stringify(jsonPayload) : undefined,
    signal: dataverseRequestTimeoutMs
      ? AbortSignal.timeout(dataverseRequestTimeoutMs)
      : undefined,
  })

  if (!response.ok) {
    // A 401 usually means the cached token went stale ahead of its expiry.
    if (response.status === 401) tokenCache = null
    throw new DataverseHttpError(
      response.status,
      response.statusText,
      await dataverseErrorDetail(response)
    )
  }
  if (response.status === 204) return {} as T
  return (await response.json()) as T
}

/** Returns the delay before the next attempt, or null when not retryable. */
function retryDelayMs(error: unknown, attempt: number): number | null {
  const backoff = 250 * 2 ** (attempt - 1)

  if (error instanceof DataverseHttpError) {
    if (!retryableStatuses.has(error.status)) return null
    return Math.max(backoff, retryAfterFromDetail(error.detail))
  }
  // Network failures and request timeouts are worth one more shot.
  if (error instanceof Error && error.name === "TimeoutError") return backoff
  if (error instanceof TypeError) return backoff
  return null
}

function retryAfterFromDetail(detail: string): number {
  const match = /retry[- ]after[^0-9]{0,4}(\d{1,4})/i.exec(detail)
  return match ? Number(match[1]) * 1000 : 0
}

async function dataverseErrorDetail(response: Response): Promise<string> {
  const retryAfter = response.headers.get("Retry-After")
  const suffix = retryAfter ? ` (Retry-After ${retryAfter})` : ""

  try {
    const payload = (await response.json()) as Record<string, unknown>
    const error =
      payload.error && typeof payload.error === "object"
        ? (payload.error as Record<string, unknown>)
        : null
    return `${String(error?.message ?? payload.message ?? "")}${suffix}`
  } catch {
    return suffix.trim()
  }
}

async function token(): Promise<string> {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000)
    return tokenCache.token

  // Concurrent cold requests would otherwise each mint their own token.
  tokenRequest ??= acquireToken().finally(() => {
    tokenRequest = null
  })
  return tokenRequest
}

async function acquireToken(): Promise<string> {
  const settings = getSettings()
  const tokenUrl = `https://login.microsoftonline.com/${settings.dataverseTenantId}/oauth2/v2.0/token`
  const body = new URLSearchParams({
    client_id: settings.dataverseClientId ?? "",
    client_secret: settings.dataverseClientSecret ?? "",
    grant_type: "client_credentials",
    scope: `${settings.dataverseUrl?.replace(/\/+$/, "")}/.default`,
  })

  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: settings.dataverseRequestTimeoutMs
      ? AbortSignal.timeout(settings.dataverseRequestTimeoutMs)
      : undefined,
  })

  if (!response.ok) {
    // The body carries the AADSTS code, which is the only actionable part.
    const detail = await entraErrorDetail(response)
    throw new Error(
      `Dataverse token request failed: ${response.status} ${response.statusText}${detail}`
    )
  }

  const payload = (await response.json()) as {
    access_token: string
    expires_in?: number
  }
  tokenCache = {
    token: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
  }
  return tokenCache.token
}

async function entraErrorDetail(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as Record<string, unknown>
    const description = payload.error_description ?? payload.error
    return description ? ` - ${String(description).split("\n")[0]}` : ""
  } catch {
    return ""
  }
}

export async function entitySetName(
  logicalName: string,
  fallback: string
): Promise<string> {
  const cached = entitySetNameCache.get(logicalName)
  if (cached) return cached

  const response = await requestDataverse<{ EntitySetName?: string }>(
    "GET",
    `${dataverseApiPath}/EntityDefinitions(LogicalName='${logicalName}')?$select=EntitySetName`
  )
  const resolved = response.EntitySetName || fallback
  entitySetNameCache.set(logicalName, resolved)
  return resolved
}

export function requireDataverse(): void {
  if (!dataverseConfigured(getSettings())) {
    throw new Error("Dataverse is not configured.")
  }
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

export function numberOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  // CCaaS expando payloads sometimes deliver numeric fields as strings.
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function booleanOrNull(value: unknown): boolean | null {
  if (typeof value === "boolean") return value
  if (value === "true") return true
  if (value === "false") return false
  return null
}

export function cleanGuid(value: string): string {
  return value.replace(/[{}]/g, "")
}

export function guidOrNull(value: string | null | undefined): string | null {
  if (!value) return null
  const clean = cleanGuid(value)
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    clean
  )
    ? clean
    : null
}

export function odataString(value: string): string {
  return value.replaceAll("'", "''")
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds)
  )
}
