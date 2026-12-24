# Engineering escalation (fields required by `exec.mjs ticket escalate --to cto`)

| Field | Flag |
|---|---|
| Ticket ID | (argument) |
| Issue summary (no personal data) | `--summary` |
| Expected behaviour | `--expected` |
| Actual behaviour | `--actual` |
| Steps to reproduce | `--steps` |
| Device and browser | `--environment` |
| Frequency | `--frequency` |
| Customer impact and priority | taken from the ticket |
| Redacted evidence | `ticket update --evidence` (screenshots with personal data removed) |
| Workarounds attempted | `--workarounds` |
