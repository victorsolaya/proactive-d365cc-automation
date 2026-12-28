import { createFileRoute } from "@tanstack/react-router"

import {
  HttpError,
  requireMonitorAccess,
} from "@/server/simulator/security.server"
import {
  cancelTrackedDeliveryTask,
  trackDeliveryTaskById,
  trackedDeliveryTasks,
  untrackTask,
} from "@/server/simulator/service.server"
import { jsonError } from "@/server/simulator/web-response.server"

export const Route = createFileRoute(
  "/api/proactive-engagement/delivery-tasks"
)({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          requireMonitorAccess(request)
          return Response.json(await trackedDeliveryTasks())
        } catch (error) {
          return jsonError(error)
        }
      },
      POST: async ({ request }) => {
        try {
          requireMonitorAccess(request)
          return Response.json(
            await trackDeliveryTaskById(await request.json())
          )
        } catch (error) {
          return jsonError(error)
        }
      },
      DELETE: async ({ request }) => {
        try {
          requireMonitorAccess(request)
          const params = new URL(request.url).searchParams
          const deliveryTaskId = params.get("deliveryTaskId")
          if (!deliveryTaskId) {
            throw new HttpError(400, "A delivery task id is required.")
          }

          // cancel=false only drops the task from the watch list.
          if (params.get("cancel") === "false") {
            return Response.json({
              deliveryTaskId,
              cancelled: false,
              untracked: untrackTask(deliveryTaskId),
            })
          }

          return Response.json(await cancelTrackedDeliveryTask(deliveryTaskId))
        } catch (error) {
          return jsonError(error)
        }
      },
    },
  },
})
