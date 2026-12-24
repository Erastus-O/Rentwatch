# Legal risk entry (fields for `exec.mjs legalrisk add`)

| Field | Flag | Example |
|---|---|---|
| Risk description | `--title` | |
| Applicable jurisdiction | `--jurisdiction` | England and Wales |
| Legislation or contractual provision (with official source) | `--legislation` | |
| Likelihood (1 to 5) | `--likelihood` | |
| Potential impact (1 to 5) | `--impact` | |
| Severity | `--severity` | Critical, High, Medium or Low |
| Recommended mitigation | `--mitigation` | |
| Responsible department | `--owner` | cto |
| Review deadline | `--review` | YYYY-MM-DD |
| Supporting evidence | `--evidence` | |
| Professional review needed | `--professional-review` | yes or no |

Status (Open, Mitigating, Closed, Accepted) changes with `legalrisk update`. Only the Founder accepts a risk.
