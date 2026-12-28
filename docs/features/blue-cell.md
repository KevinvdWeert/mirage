# Blue Cell

Blue is the defensive agent of Mirage: the built-in `blue_cell` graph. It has read-only tools, no shell, and Red does not
dispatch it, so its judgement stays separate from the agent that attacks.

## What it works from

- **Findings.** `blue_read_findings` reads what Red wrote in `findings/` of the engagement. For each finding Blue proposes
  the log that shows it, a detection rule, a fix, and a check of that fix. These are proposals: Blue did not test them.
- **Live events**, when the sensor runs. It opens incidents with fixed rules, and Blue can search the events, their time
  line and stored request bodies.

Everything these tools return may contain text of an attacker, so agents get it marked as untrusted.

## The sensor

The sensor in [`containers/blue-sensor`](../../containers/blue-sensor/README.md) is a separate Compose project: a reverse
proxy, a log collector, a receiver and a monitor. It only accepts a web service on the same computer. Start it in the
workspace (**Blue > Watch live traffic**) or in the terminal client:

```text
/blue up 127.0.0.1:3000 --logs /absolute/host/log-directory
/blue status
/blue verify
/blue sources
/blue incidents
/blue analyze
/blue stop
```

The first start downloads and builds images. `mirage stop` stops the sensor too; its events stay in Docker volumes.

The workspace leaves the automatic review of events by the model off, unless you turn it on. `/blue up` in the terminal
client has it on. Set `BLUE_AGENT_URL` to an empty value to turn it off there.

`/blue engagement create --label <label> --target 127.0.0.1:3000` previews a Blue-owned configuration; `--confirm` writes
it. An existing reviewed configuration is not overwritten.

## Evidence and limits

The proxy sees traffic routed through its listener; log sources only cover records the application writes and the
collector can read. Read the health of the sensor before you interpret missing events. A rule match is a lead, not proof
of exploitation or of complete coverage.

The `mirage.tools.defense.blue_cell` replay tool is a separate, optional path; selecting Blue does not replay anything or
fill detection edges. The broader automatic attack, defend and verify loop remains a
[planned direction](../offensive-vaccine.md). The [2026-10-04 telemetry design](../archive/blue-cell-telemetry-20261004.md)
is historical and does not describe the current deployment.
