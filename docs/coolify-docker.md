# Coolify Docker Deployment

Use Coolify's Dockerfile build pack for this project. Do not use Nixpacks auto-detection: this is a TanStack Start full-stack app, not a static Vite SPA.

## Coolify Settings

- Build Pack: `Dockerfile`
- Dockerfile: `Dockerfile`
- Port: `3000`
- Health check path: `/health`
- Replicas: `1` (see [Single Instance Only](#single-instance-only))

## Single Instance Only

Active calls, the event stream, and the delivery task watch list all live in
process memory. Running more than one replica breaks the app in ways that look
like intermittent bugs:

- an ACS callback can land on a replica that never saw the `IncomingCall`, so the
  call is never answered, played, or hung up
- delivery tasks tracked on one replica are invisible to the others, so the task
  panel and the assertion matrix show gaps
- a restart or redeploy loses in-flight calls, and their callbacks then match
  nothing

Keep replicas at `1`, turn off autoscaling, and expect a redeploy to drop
whatever calls were live. Nothing here is persisted by design: the simulator is a
test harness, and Dataverse holds the durable record.

## Prerequisites

Beyond the ACS and Dataverse setup in the README:

- The Dataverse application user behind `DATAVERSE_CLIENT_ID` needs the
  **Omnichannel agent** or **Omnichannel supervisor** role. Without it,
  `CCaaS_GetDeliveryTasks` returns 403 and the Delivery Tasks panel stays empty.
- `PUBLIC_BASE_URL` must be reachable from Azure. ACS fetches the generated
  tones at `/api/media/tone/:kind/wav` while a call is connected, so the
  `sit_tone` and `fax_tone` behaviors fail if that origin is private. The media
  routes are intentionally unauthenticated for this reason.

## Required Environment Variables

Set these in Coolify as runtime environment variables:

- `PUBLIC_BASE_URL=https://your-coolify-domain.example`
- `CALLBACK_PATH=/api/callbacks`
- `MONITOR_API_KEY=...`
- `WEBHOOK_SHARED_SECRET=...`
- `ACS_CONNECTION_STRING=...`
- `COGNITIVE_SERVICES_ENDPOINT=...`
- `DATAVERSE_URL=...`
- `DATAVERSE_TENANT_ID=...`
- `DATAVERSE_CLIENT_ID=...`
- `DATAVERSE_CLIENT_SECRET=...`
- `DATAVERSE_CONTACT_FIELD_PREFIX=new`

> [!WARNING]
> `WEBHOOK_SHARED_SECRET` is optional in code but not in practice. Leaving it
> empty makes `/api/incomingCall` and `/api/callbacks` open to the internet, so
> anyone can post fake call events at a public deployment.

## Optional Environment Variables

All of these have working defaults; set them only to tune behavior.

- `DATAVERSE_REQUEST_TIMEOUT_MS=20000`
- `DATAVERSE_CACHE_TTL_MS=300000`
- `DELIVERY_TASK_POLL_MS=5000`
- `DELIVERY_TASK_RETENTION_MS=1800000`
- `CALL_STATE_TTL_MS=3600000`
- `RECENT_EVENT_LIMIT=100`
- `DEFAULT_LOCALE`, `DEFAULT_VOICE_NAME`
- `DATAVERSE_CONSENT_PURPOSE_ID`, `DATAVERSE_CONSENT_PURPOSE_NAME`,
  `DATAVERSE_CONSENT_SOURCE`, `DATAVERSE_CONSENT_REASON`

`DELIVERY_TASK_POLL_MS` is the one worth thinking about: it sets how often each
live delivery task is re-read from `CCaaS_GetDeliveryTasks`. Lower values give a
faster-moving panel at the cost of more Dataverse calls per tracked task.

## Azure Endpoints

Point these at the deployed origin:

| Purpose | URL | Header |
| --- | --- | --- |
| Event Grid incoming call webhook | `https://<domain>/api/incomingCall` | `x-webhook-secret: <WEBHOOK_SHARED_SECRET>` |
| ACS Call Automation callback | `https://<domain>/api/callbacks` | set automatically by the app |

The app answers Event Grid's `SubscriptionValidationEvent` on
`/api/incomingCall`, so the subscription validates on creation. Filter the
subscription to the ACS numbers used as simulated customers, otherwise unrelated
call events reach the app.

## Persist Scenario Edits

Browser scenario edits are saved by the server to `SCENARIOS_PATH`. The default path is inside the container image and will reset on redeploy.

For persistence, add a Coolify volume and set:

```text
SCENARIOS_PATH=/app/data/scenarios.json
```

Mount the volume to:

```text
/app/data
```

Seed `/app/data/scenarios.json` once from `config/scenarios.sample.json` if you want the current sample scenarios as the starting point.

This is the only path the app writes to.

## After Deploying

1. Open the monitor and enter `MONITOR_API_KEY`. If the setup gate appears, the
   issue cards name the missing variables.
2. Check the status popover: ACS, TTS, Dataverse and the callback URL should all
   read as configured, and the callback URL must be the public HTTPS origin.
3. Start an experiment with one contact and confirm the result shows a tracked
   task rather than the "legacy API, no task tracking" badge. That badge means
   the environment only exposes `CCaaS_CreateProactiveVoiceDelivery`.
4. If the Delivery Tasks panel reports a 403, the application user is missing the
   Omnichannel role.
