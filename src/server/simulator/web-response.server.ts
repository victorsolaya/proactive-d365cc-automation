import { DataverseHttpError } from "./dataverse-client.server"
import { HttpError } from "./security.server"

export function jsonError(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json({ detail: error.message }, { status: error.status })
  }

  // Surface the Dataverse status so the monitor can tell "the app user lacks
  // the Omnichannel role" (403) apart from a real server fault.
  if (error instanceof DataverseHttpError) {
    return Response.json(
      { detail: error.message },
      { status: passthroughStatus(error.status) }
    )
  }

  const message = error instanceof Error ? error.message : String(error)
  return Response.json({ detail: message }, { status: 500 })
}

/** Client-side Dataverse failures are reported as-is; the rest read as 502. */
function passthroughStatus(status: number): number {
  return status >= 400 && status < 500 ? status : 502
}

/** Both webhooks are public endpoints, so an oversized body is rejected. */
const maxWebhookBodyBytes = 1_048_576

/**
 * Reads a webhook body defensively: a body that is too large or not JSON is a
 * client error, not a server fault, and used to surface as an opaque 500.
 */
export async function readWebhookJson(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0")
  if (declaredLength > maxWebhookBodyBytes) {
    throw new HttpError(413, "Webhook payload is too large.")
  }

  const body = await request.text()
  if (body.length > maxWebhookBodyBytes) {
    throw new HttpError(413, "Webhook payload is too large.")
  }

  try {
    return JSON.parse(body)
  } catch {
    throw new HttpError(400, "Webhook payload is not valid JSON.")
  }
}
