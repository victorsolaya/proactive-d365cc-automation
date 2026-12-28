import { createFileRoute } from "@tanstack/react-router"

import { isToneKind, toneKinds, toneWav } from "@/server/simulator/tone.server"

/**
 * Generated tones referenced from scenario SSML as <audio src="...">. ACS
 * fetches these, so they stay unauthenticated like the voicemail tone route.
 */
export const Route = createFileRoute("/api/media/tone/$kind/wav")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const kind = params.kind
        if (!isToneKind(kind)) {
          return Response.json(
            {
              detail: `Unknown tone '${kind}'. Use one of ${toneKinds.join(", ")}.`,
            },
            { status: 404 }
          )
        }

        const tone = toneWav(kind)
        const body = tone.buffer.slice(
          tone.byteOffset,
          tone.byteOffset + tone.byteLength
        ) as ArrayBuffer

        return new Response(body, {
          headers: {
            "Cache-Control": "public, max-age=31536000, immutable",
            "Content-Type": "audio/wav",
          },
        })
      },
    },
  },
})
