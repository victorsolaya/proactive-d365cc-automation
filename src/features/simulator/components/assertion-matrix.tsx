import { CheckCircle2Icon, DownloadIcon, XCircleIcon } from "lucide-react"
import * as React from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"

import { buildAssertionMatrix } from "../outcomes"
import type { AssertionVerdict, OutcomeAssertionRow } from "../outcomes"
import type { DeliveryTimeline, TrackedDeliveryTask } from "../types"
import { Section } from "./section"
import { SensitiveValue } from "./sensitive-value"
import { StatusBadge } from "./status-badge"

/**
 * Expected outcome vs what Dynamics 365 reported, per attempt. This is the
 * difference between watching a test and verifying one: each row states the
 * behavior the simulator produced and whether the resulting SIP code and
 * result match the documented outcome table.
 */
export function AssertionMatrix({
  tasks,
  timelines,
  revealSensitive,
}: {
  tasks: TrackedDeliveryTask[]
  timelines: DeliveryTimeline[]
  revealSensitive: boolean
}) {
  const summary = React.useMemo(
    () => buildAssertionMatrix(tasks, timelines),
    [tasks, timelines]
  )

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(summary, null, 2)], {
      type: "application/json",
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "proactive-outcome-assertions.json"
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Section
      title="Outcome Assertions"
      meta={
        <div className="flex items-center gap-2">
          <span>
            {summary.pass}/{summary.rows.length} pass
          </span>
          {summary.fail ? (
            <Badge variant="destructive">{summary.fail} fail</Badge>
          ) : null}
          {summary.undocumented ? (
            <Badge
              variant="outline"
              className="border-warning/35 bg-warning/10 text-warning"
            >
              {summary.undocumented} undocumented
            </Badge>
          ) : null}
          {summary.unknown ? (
            <Badge variant="outline">{summary.unknown} unknown</Badge>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={exportJson}
            disabled={!summary.rows.length}
          >
            <DownloadIcon />
            Export
          </Button>
        </div>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Verdict</TableHead>
            <TableHead>Behavior</TableHead>
            <TableHead>Expected</TableHead>
            <TableHead>Reported</TableHead>
            <TableHead>SIP</TableHead>
            <TableHead>To</TableHead>
            <TableHead>Match</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {summary.rows.length ? (
            summary.rows.map((row) => (
              <AssertionRow
                key={row.key}
                row={row}
                revealSensitive={revealSensitive}
              />
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={7} className="text-muted-foreground">
                No attempts to verify yet. Start an experiment, or track a
                delivery task id.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Section>
  )
}

function AssertionRow({
  row,
  revealSensitive,
}: {
  row: OutcomeAssertionRow
  revealSensitive: boolean
}) {
  const { assertion } = row

  return (
    <TableRow title={assertion.reason}>
      <TableCell>
        <VerdictBadge verdict={assertion.verdict} />
      </TableCell>
      <TableCell>
        <div className="grid gap-0.5">
          <span className="font-medium">
            {row.reachability ?? "unidentified"}
          </span>
          {assertion.behavior ? (
            <span className="text-xs text-muted-foreground">
              {assertion.behavior}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="text-xs">
        {assertion.expectedResults.length
          ? assertion.expectedResults.join(" / ")
          : "-"}
        {assertion.expectedSipCodes.length ? (
          <span className="text-muted-foreground">
            {" "}
            ({assertion.expectedSipCodes.join(", ")})
          </span>
        ) : null}
      </TableCell>
      <TableCell>
        {assertion.observedResult ? (
          <StatusBadge value={assertion.observedResult} />
        ) : (
          <span className="text-muted-foreground">pending</span>
        )}
      </TableCell>
      <TableCell className="text-xs">
        {assertion.observedSipCode === null ? (
          "-"
        ) : (
          <span className="grid gap-0.5">
            <span className="font-mono">{assertion.observedSipCode}</span>
            {assertion.sipImpliedResult ? (
              <span className="text-muted-foreground">
                implies {assertion.sipImpliedResult}
              </span>
            ) : null}
          </span>
        )}
      </TableCell>
      <TableCell>
        <SensitiveValue
          value={row.toNumber}
          reveal={revealSensitive}
          kind="phone"
        />
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">
        {row.correlation ?? "no delivery row"}
      </TableCell>
    </TableRow>
  )
}

function VerdictBadge({ verdict }: { verdict: AssertionVerdict }) {
  const tone: Record<AssertionVerdict, string> = {
    pass: "border-success/35 bg-success/10 text-success",
    fail: "border-destructive/35 bg-destructive/10 text-destructive",
    undocumented: "border-warning/35 bg-warning/10 text-warning",
    unknown: "border-border bg-input/30 text-muted-foreground",
  }

  return (
    <Badge variant="outline" className={cn("gap-1", tone[verdict])}>
      {verdict === "pass" ? (
        <CheckCircle2Icon className="size-3" />
      ) : verdict === "fail" ? (
        <XCircleIcon className="size-3" />
      ) : null}
      {verdict}
    </Badge>
  )
}
