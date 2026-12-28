import { createFileRoute } from "@tanstack/react-router"

import { requireMonitorAccess } from "@/server/simulator/security.server"
import { runProactiveOperation } from "@/server/simulator/service.server"
import { jsonError } from "@/server/simulator/web-response.server"

export const Route = createFileRoute("/api/proactive-engagement/operations")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          requireMonitorAccess(request)
          return Response.json(
            await runProactiveOperation(await request.json())
          )
        } catch (error) {
          return jsonError(error)
        }
      },
    },
  },
})
