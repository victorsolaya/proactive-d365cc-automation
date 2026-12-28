import type {
  ContactChainingStatus,
  DeliveryTaskDelivery,
  DeliveryTaskOperation,
  DeliveryTaskSnapshot,
} from "@/features/simulator/types"

import {
  booleanOrNull,
  cleanGuid,
  DataverseHttpError,
  dataverseApiPath,
  guidOrNull,
  numberOrNull,
  requestDataverse,
  requireDataverse,
  stringOrNull,
} from "./dataverse-client.server"

/**
 * Wrappers around the Dynamics 365 Contact Center CCaaS actions and functions
 * used to drive and observe proactive engagement.
 *
 * Docs: https://learn.microsoft.com/en-us/dynamics365/contact-center/extend/api/ccaas_createproactivedelivery
 */

const apiVersion = "1.0"

/** Contacts per CCaaS_CreateProactiveDelivery request (contact chaining limit). */
export const maxContactsPerDelivery = 5

export type ProactiveDeliveryWindow = {
  Start: string
  End: string
}

export type ProactiveDeliveryContact = {
  uniqueIdentifier: string
  firstName: string
  lastName: string
  mobilePhoneNumber: string
  businessPhoneNumber?: string
  homePhoneNumber?: string
  email?: string
  city?: string
  state?: string
  country?: string
  addressline?: string
  postalcode?: string
  timezone?: string
  inputAttributes?: Record<string, unknown>
  windows?: ProactiveDeliveryWindow[]
}

export type CreateProactiveDeliveryResult = {
  DeliveryId?: string
  DeliveryTaskId?: string
}

/**
 * The current, multi-feature create action. Returns DeliveryTaskId, which is
 * the only way into CCaaS_GetDeliveryTasks and CCaaS_CancelDeliveryTask.
 *
 * Contacts and Windows are sent as JSON strings, matching the documented
 * samples - the action does not accept them as real JSON arrays.
 */
export async function createProactiveDelivery({
  configId,
  contacts,
  requestId,
  priority,
  windows,
}: {
  configId: string
  contacts: ProactiveDeliveryContact[]
  requestId?: string
  priority?: string
  windows?: ProactiveDeliveryWindow[]
}): Promise<CreateProactiveDeliveryResult> {
  requireDataverse()

  if (!contacts.length) throw new Error("At least one contact is required.")
  if (contacts.length > maxContactsPerDelivery) {
    throw new Error(
      `CCaaS_CreateProactiveDelivery accepts at most ${maxContactsPerDelivery} contacts per request.`
    )
  }

  const payload: Record<string, unknown> = {
    ApiVersion: apiVersion,
    ProactiveEngagementConfigId: cleanGuid(configId),
    Contacts: JSON.stringify(contacts),
  }
  if (requestId) payload.RequestId = cleanGuid(requestId)
  if (priority) payload.Priority = priority
  if (windows?.length) payload.Windows = JSON.stringify(windows)

  return requestDataverse<CreateProactiveDeliveryResult>(
    "POST",
    `${dataverseApiPath}/CCaaS_CreateProactiveDelivery`,
    payload
  )
}

/**
 * First-generation voice action. Kept as a fallback for environments that do
 * not expose CCaaS_CreateProactiveDelivery; it returns no DeliveryTaskId.
 */
export async function createProactiveVoiceDelivery({
  configId,
  contactId,
  phoneNumber,
  inputAttributes = {},
  windows,
}: {
  configId: string
  contactId: string
  phoneNumber: string
  inputAttributes?: Record<string, unknown>
  windows?: ProactiveDeliveryWindow[]
}): Promise<{ DeliveryId?: string }> {
  requireDataverse()

  const payload: Record<string, unknown> = {
    ApiVersion: apiVersion,
    ProactiveEngagementConfigId: cleanGuid(configId),
    DestinationPhoneNumber: phoneNumber,
    ContactId: cleanGuid(contactId),
    InputAttributes: JSON.stringify(inputAttributes),
  }
  if (windows?.length) payload.Windows = windows

  return requestDataverse<{ DeliveryId?: string }>(
    "POST",
    `${dataverseApiPath}/CCaaS_CreateProactiveVoiceDelivery`,
    payload
  )
}

/**
 * The docs sample passes the GUID unquoted. Some environments bind the
 * parameter as Edm.String and demand quotes, so the working variant is
 * discovered once and reused.
 */
type GuidParameterStyle = "bare" | "quoted"
let deliveryTaskGuidStyle: GuidParameterStyle | null = null

/** The reference page documents v9.0; the rest of the app uses v9.2. */
const deliveryTaskApiPaths = [dataverseApiPath, "/api/data/v9.0"] as const
let deliveryTaskApiPath: string | null = null

export function resetDeliveryTaskProbeCache(): void {
  deliveryTaskGuidStyle = null
  deliveryTaskApiPath = null
}

export async function getDeliveryTask(
  deliveryTaskId: string
): Promise<DeliveryTaskSnapshot | null> {
  requireDataverse()

  const guid = guidOrNull(deliveryTaskId)
  if (!guid) throw new Error(`'${deliveryTaskId}' is not a valid task id.`)

  const response = await getDeliveryTaskRaw(guid)
  const first = (response.value ?? []).at(0)
  return first ? deliveryTaskFromExpando(first) : null
}

type DeliveryTaskResponse = {
  value?: Array<Record<string, unknown>>
}

async function getDeliveryTaskRaw(guid: string): Promise<DeliveryTaskResponse> {
  const attempts: Array<{ path: string; style: GuidParameterStyle }> = []

  // Try the known-good combination first, then fall back to probing.
  for (const path of deliveryTaskApiPath
    ? [deliveryTaskApiPath]
    : deliveryTaskApiPaths) {
    for (const style of deliveryTaskGuidStyle
      ? [deliveryTaskGuidStyle]
      : (["bare", "quoted"] as const)) {
      attempts.push({ path, style })
    }
  }

  let lastError: unknown = null

  for (const attempt of attempts) {
    const parameter = attempt.style === "bare" ? guid : `'${guid}'`
    try {
      const response = await requestDataverse<DeliveryTaskResponse>(
        "GET",
        `${attempt.path}/CCaaS_GetDeliveryTasks(DeliveryTaskId=${parameter})`
      )
      deliveryTaskApiPath = attempt.path
      deliveryTaskGuidStyle = attempt.style
      return response
    } catch (error) {
      lastError = error
      // Only a shape/route mismatch is worth another variant. A 403 means the
      // caller lacks the Omnichannel role and no variant will help.
      if (!isParameterShapeError(error)) throw error
    }
  }

  throw lastError
}

function isParameterShapeError(error: unknown): boolean {
  return (
    error instanceof DataverseHttpError &&
    (error.status === 400 || error.status === 404)
  )
}

export async function cancelDeliveryTask(
  deliveryTaskId: string
): Promise<void> {
  requireDataverse()

  const guid = guidOrNull(deliveryTaskId)
  if (!guid) throw new Error(`'${deliveryTaskId}' is not a valid task id.`)

  await requestDataverse(
    "POST",
    `${dataverseApiPath}/CCaaS_CancelDeliveryTask`,
    { ApiVersion: apiVersion, DeliveryTaskId: guid }
  )
}

/**
 * Suspend, Resume or Cancel at the proactive engagement configuration level -
 * the way to pause the dialer mid-test without touching the workstream.
 */
export async function createOperation({
  operation,
  configId,
  deliveryId,
}: {
  operation: DeliveryTaskOperation
  configId?: string | null
  deliveryId?: string | null
}): Promise<void> {
  requireDataverse()

  if (!configId && !deliveryId) {
    throw new Error(
      "CCaaS_CreateOperation needs a proactive engagement config id or a delivery id."
    )
  }

  const payload: Record<string, unknown> = {
    ApiVersion: apiVersion,
    Operation: operation,
  }
  if (configId) payload.ProactiveEngagementConfigId = cleanGuid(configId)
  if (deliveryId) payload.DeliveryId = cleanGuid(deliveryId)

  await requestDataverse(
    "POST",
    `${dataverseApiPath}/CCaaS_CreateOperation`,
    payload
  )
}

/**
 * CCaaS_GetDeliveryTasks returns expando objects in camelCase, unlike the
 * snake_case msdyn_* columns of the delivery table.
 */
export function deliveryTaskFromExpando(
  item: Record<string, unknown>
): DeliveryTaskSnapshot {
  return {
    delivery_task_id: String(item.deliveryTaskId ?? ""),
    organization_id: stringOrNull(item.organizationId),
    status: stringOrNull(item.status),
    retry_count: numberOrNull(item.retryCount),
    max_retry_count: numberOrNull(item.maxRetryCount),
    when_created: stringOrNull(item.whenCreated),
    next_scheduled_time: stringOrNull(item.nextScheduledTime),
    last_attempted_time: stringOrNull(item.lastAttemptedTime),
    fallback_attempted: booleanOrNull(item.fallbackAttempted),
    channel_type: stringOrNull(item.channelType),
    proactive_engagement_config_id: stringOrNull(
      item.proactiveEngagementConfigId
    ),
    expiration_date: stringOrNull(item.expirationDate),
    reattempt_delay: numberOrNull(item.reattemptDelay),
    reattempt_settings: numberList(item.reattemptSettings),
    contact_ids: stringList(item.contactIds),
    request_id: stringOrNull(item.requestId),
    customer_reached: booleanOrNull(item.customerReached),
    callback_attempt_count: numberOrNull(item.callbackAttemptCount),
    contact_chaining_status: contactChainingStatusFromExpando(
      item.contactChainingStatus
    ),
    deliveries: deliveriesFromExpando(item.deliveries),
  }
}

function contactChainingStatusFromExpando(
  value: unknown
): ContactChainingStatus | null {
  if (!value || typeof value !== "object") return null
  const item = value as Record<string, unknown>

  return {
    current_loop_number: numberOrNull(item.currentLoopNumber),
    current_contact_index_attempted: numberOrNull(
      item.currentContactIndexAttempted
    ),
    current_contact_id_attempted: stringOrNull(item.currentContactIdAttempted),
    current_phone_index_attempted: numberOrNull(
      item.currentPhoneIndexAttempted
    ),
    current_phone_number_type_id_attempted: stringOrNull(
      item.currentPhoneNumberTypeIdAttempted
    ),
    total_contacts_in_chain: numberOrNull(item.totalContactsInChain),
    total_phones_in_current_contact: numberOrNull(
      item.totalPhonesInCurrentContact
    ),
    total_phones_in_chain: numberOrNull(item.totalPhonesInChain),
    total_eligible_phones_in_chain: numberOrNull(
      item.totalEligiblePhonesInChain
    ),
    total_eligible_phones_in_current_contact: numberOrNull(
      item.totalEligiblePhonesInCurrentContact
    ),
    are_loops_exhausted: booleanOrNull(item.areLoopsExhausted),
    is_chain_exhausted: booleanOrNull(item.isChainExhausted),
    seq_no: numberOrNull(item.seqNo),
    last_delivery_result: stringOrNull(item.lastDeliveryResult),
  }
}

function deliveriesFromExpando(value: unknown): DeliveryTaskDelivery[] {
  if (!Array.isArray(value)) return []

  return value
    .filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) && typeof entry === "object"
    )
    .map((entry) => ({
      id: stringOrNull(entry.id),
      status: stringOrNull(entry.status),
      result: stringOrNull(entry.result),
      // sipCode/sipMessage are returned by the service but not yet documented.
      sip_code: numberOrNull(entry.sipCode),
      sip_message: stringOrNull(entry.sipMessage),
    }))
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? (value.map(stringOrNull).filter(Boolean) as string[])
    : []
}

function numberList(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map(numberOrNull).filter((entry) => entry !== null)
    : []
}

/** Statuses after which polling a task adds nothing. */
const terminalTaskStatuses = new Set([
  "complete",
  "completed",
  "expired",
  "cancelled",
  "canceled",
  "error",
])

export function isTerminalTaskStatus(status: string | null): boolean {
  return status ? terminalTaskStatuses.has(status.trim().toLowerCase()) : false
}
