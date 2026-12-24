# RentWatch

Rent accounts for small private landlords in England and their tenants. See README.md for the product, the
server, the tests and the build scripts.

## Environment

The public website (not the landlord or tenant app) is hosted on Vercel, in the team "Rentwatch", project
"rentwatch", linked to the GitHub repository erastus-o/rentwatch. Vercel builds it with
`npm run build:site-preview` and serves `dist/site` (see vercel.json).

| Environment | Address | Deploys from |
|---|---|---|
| Production | https://rentwatch.org.uk | the production branch, `claude/sweet-ritchie-netawp` |
| Preview (staging) | https://staging.rentwatch.org.uk | the `stage-3` branch |

Vercel project ID: `prj_lKXt1gXxhENvYpRvdptMvDCi0gxw`. DNS for rentwatch.org.uk is at GoDaddy (nameservers
`ns25/ns26.domaincontrol.com`): the root needs an A record to Vercel (216.198.79.1) and `staging` a CNAME to
`5b0d9ffa46a20552.vercel-dns-017.com`.

The landlord and tenant app is a long-running Node server (SQLite, background jobs) and is not on Vercel. Until it has
a host, the website's sign-in, sign-up and demo buttons open the clickable demo (`RW_APP_URL` sets where they go).

## AI executive team

The company also runs an AI executive team (CEO, Executive Assistant, CPO, CTO, CFO, CMO, CHRO, CLO, Head of Customer Support)
from `company/`. When a message starts with `@CEO`, `@EA`, `@CPO`, `@CTO`, `@CFO`, `@CMO`, `@HR`, `@LEGAL`, `@SUPPORT` or `@TEAM`, or uses one of its slash commands, read and follow
`company/CLAUDE.md`. How to use it: `company/README.md`.
