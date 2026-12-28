import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type {
  AppStatus,
  CancelDeliveryTaskResult,
  Contact,
  ContactAddressBatchResult,
  ContactAddressResult,
  ContactConsentPatch,
  ContactConsentResult,
  DeleteProactiveDeliveriesResult,
  ContactStatusPatch,
  DeliveryTaskOperation,
  DeliveryTaskOperationResult,
  PatchStatusResult,
  ProactiveDeliveriesPayload,
  ProactiveEngagementConfig,
  Scenario,
  SetupStatus,
  StartProactiveExperimentInput,
  StartProactiveExperimentResult,
  TrackedDeliveryTask,
} from "./types"

const simulatorKeys = {
  all: ["simulator"] as const,
  status: (apiKey: string) => [...simulatorKeys.all, "status", apiKey] as const,
  contacts: (apiKey: string) =>
    [...simulatorKeys.all, "contacts", apiKey] as const,
  scenarios: (apiKey: string) =>
    [...simulatorKeys.all, "scenarios", apiKey] as const,
  proactiveConfigs: (apiKey: string) =>
    [...simulatorKeys.all, "proactive-configs", apiKey] as const,
  proactiveDeliveries: (apiKey: string) =>
    [...simulatorKeys.all, "proactive-deliveries", apiKey] as const,
  deliveryTasks: (apiKey: string) =>
    [...simulatorKeys.all, "delivery-tasks", apiKey] as const,
  setup: () => [...simulatorKeys.all, "setup"] as const,
}

const deliveryTasksPath = "/api/proactive-engagement/delivery-tasks"

export function useSetupStatusQuery() {
  return useQuery({
    queryKey: simulatorKeys.setup(),
    queryFn: () => fetchJson<SetupStatus>("/api/setup"),
    staleTime: 3000,
  })
}

export function useMonitorStatusQuery(apiKey: string, autoRefresh: boolean) {
  const enabled = Boolean(apiKey)

  return useQuery({
    queryKey: simulatorKeys.status(apiKey),
    queryFn: () => fetchMonitorJson<AppStatus>("/api/status", apiKey),
    enabled,
    refetchInterval: enabled && autoRefresh ? 3000 : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
  })
}

export function useMonitorContactsQuery(apiKey: string, autoRefresh: boolean) {
  const enabled = Boolean(apiKey)

  return useQuery({
    queryKey: simulatorKeys.contacts(apiKey),
    queryFn: () => fetchMonitorJson<Contact[]>("/api/contacts", apiKey),
    enabled,
    refetchInterval: enabled && autoRefresh ? 3000 : false,
  })
}

export function useMonitorScenariosQuery(apiKey: string) {
  return useQuery({
    queryKey: simulatorKeys.scenarios(apiKey),
    queryFn: () =>
      fetchMonitorJson<Record<string, Scenario>>("/api/scenarios", apiKey),
    enabled: Boolean(apiKey),
    staleTime: 60_000,
  })
}

export function useProactiveEngagementConfigsQuery(apiKey: string) {
  return useQuery({
    queryKey: simulatorKeys.proactiveConfigs(apiKey),
    queryFn: () =>
      fetchMonitorJson<ProactiveEngagementConfig[]>(
        "/api/proactive-engagement/configs",
        apiKey
      ),
    enabled: Boolean(apiKey),
    staleTime: 60_000,
  })
}

export function useProactiveDeliveriesQuery(
  apiKey: string,
  autoRefresh: boolean
) {
  const enabled = Boolean(apiKey)

  return useQuery({
    queryKey: simulatorKeys.proactiveDeliveries(apiKey),
    queryFn: () =>
      fetchMonitorJson<ProactiveDeliveriesPayload>(
        "/api/proactive-engagement/deliveries",
        apiKey
      ),
    enabled,
    refetchInterval: enabled && autoRefresh ? 3000 : false,
    refetchIntervalInBackground: true,
  })
}

/**
 * Delivery tasks are refreshed server-side on read, so the interval here also
 * drives how often CCaaS_GetDeliveryTasks is called.
 */
export function useDeliveryTasksQuery(apiKey: string, autoRefresh: boolean) {
  const enabled = Boolean(apiKey)

  return useQuery({
    queryKey: simulatorKeys.deliveryTasks(apiKey),
    queryFn: () =>
      fetchMonitorJson<TrackedDeliveryTask[]>(deliveryTasksPath, apiKey),
    enabled,
    refetchInterval: enabled && autoRefresh ? 5000 : false,
    refetchIntervalInBackground: true,
  })
}

export function useTrackDeliveryTaskMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (deliveryTaskId: string) =>
      fetchMonitorJson<TrackedDeliveryTask | null>(deliveryTasksPath, apiKey, {
        method: "POST",
        body: JSON.stringify({ deliveryTaskId }),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: simulatorKeys.deliveryTasks(apiKey),
      }),
  })
}

export function useCancelDeliveryTaskMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      deliveryTaskId,
      cancel,
    }: {
      deliveryTaskId: string
      cancel: boolean
    }) =>
      fetchMonitorJson<CancelDeliveryTaskResult>(
        `${deliveryTasksPath}?deliveryTaskId=${encodeURIComponent(deliveryTaskId)}&cancel=${cancel}`,
        apiKey,
        { method: "DELETE" }
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.deliveryTasks(apiKey),
        }),
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.proactiveDeliveries(apiKey),
        }),
      ])
    },
  })
}

export function useProactiveOperationMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      operation: DeliveryTaskOperation
      configId?: string | null
      deliveryId?: string | null
    }) =>
      fetchMonitorJson<DeliveryTaskOperationResult>(
        "/api/proactive-engagement/operations",
        apiKey,
        { method: "POST", body: JSON.stringify(input) }
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.deliveryTasks(apiKey),
        }),
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.proactiveDeliveries(apiKey),
        }),
      ])
    },
  })
}

export function useStartProactiveExperimentMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: StartProactiveExperimentInput) =>
      fetchMonitorJson<StartProactiveExperimentResult>(
        "/api/proactive-engagement/deliveries",
        apiKey,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.status(apiKey),
        }),
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.proactiveDeliveries(apiKey),
        }),
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.deliveryTasks(apiKey),
        }),
      ])
    },
  })
}

export function useDeleteProactiveDeliveriesMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () =>
      fetchMonitorJson<DeleteProactiveDeliveriesResult>(
        "/api/proactive-engagement/deliveries",
        apiKey,
        { method: "DELETE" }
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.status(apiKey),
        }),
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.proactiveDeliveries(apiKey),
        }),
      ])
    },
  })
}

export function useSaveScenariosMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (scenarios: Record<string, Scenario>) =>
      fetchMonitorJson<Record<string, Scenario>>("/api/scenarios", apiKey, {
        method: "PUT",
        body: JSON.stringify(scenarios),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: simulatorKeys.scenarios(apiKey),
      })
    },
  })
}

export function usePatchContactStatusMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { contactId: string; patch: ContactStatusPatch }) =>
      fetchMonitorJson<PatchStatusResult>(
        `/api/contacts/${encodeURIComponent(input.contactId)}/simulator-status`,
        apiKey,
        {
          method: "PATCH",
          body: JSON.stringify(input.patch),
        }
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.status(apiKey),
        }),
        queryClient.invalidateQueries({
          queryKey: simulatorKeys.contacts(apiKey),
        }),
      ])
    },
  })
}

export function usePatchContactConsentMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { contactId: string; patch: ContactConsentPatch }) =>
      fetchMonitorJson<ContactConsentResult>(
        `/api/contacts/${encodeURIComponent(input.contactId)}/consent`,
        apiKey,
        {
          method: "PATCH",
          body: JSON.stringify(input.patch),
        }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: simulatorKeys.contacts(apiKey),
      })
    },
  })
}

export function useRemoveContactConsentMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { contactId: string }) =>
      fetchMonitorJson<ContactConsentResult>(
        `/api/contacts/${encodeURIComponent(input.contactId)}/consent`,
        apiKey,
        { method: "DELETE" }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: simulatorKeys.contacts(apiKey),
      })
    },
  })
}

export function useRandomizeContactAddressMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { contactId: string }) =>
      fetchMonitorJson<ContactAddressResult>(
        `/api/contacts/${encodeURIComponent(input.contactId)}/address`,
        apiKey,
        { method: "PATCH" }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: simulatorKeys.contacts(apiKey),
      })
    },
  })
}

export function useRandomizeAllContactAddressesMutation(apiKey: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () =>
      fetchMonitorJson<ContactAddressBatchResult>(
        "/api/contacts/address",
        apiKey,
        { method: "PATCH" }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: simulatorKeys.contacts(apiKey),
      })
    },
  })
}

async function fetchMonitorJson<T>(
  path: string,
  apiKey: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { "x-monitor-api-key": apiKey } : {}),
      ...init.headers,
    },
  })

  if (!response.ok) {
    const message = await errorMessage(response)
    throw new Error(message)
  }

  return (await response.json()) as T
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
    },
  })

  if (!response.ok) {
    const message = await errorMessage(response)
    throw new Error(message)
  }

  return (await response.json()) as T
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { detail?: string }
    return payload.detail || `${response.status} ${response.statusText}`
  } catch {
    return `${response.status} ${response.statusText}`
  }
}
