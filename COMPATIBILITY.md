# Published Distilled release

Generated from [Distilled v1.0.0-rc.24](https://github.com/alchemy-run/distilled/tree/f0c442f793370b1e3f27086ac04277e28acaa425).

Blood 0.0.19 checked 157,168 of 158,331 ordinary SDK operations (99.27%) plus 1,539 GraphQL roots. The source scan matched 3,649 service modules from 154 Smithy generators. A compiler check establishes that the generated code type-checks. It does not test the remote service, credentials or exact wire behavior.

## Offline protocol checks

A separate Blood app passed 18 Google and Cloudflare tests from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed). It also passed 4 Google URL checks and native error checks. No live credentials were used.

Using the same generator on the pinned Smithy test services, 46 AWS Query and EC2 Query request comparisons and 41 response comparisons passed. 44 operation cases were skipped. These scenarios exercise shared protocol code and do not measure how many production operations work.

## Service operations

Each SDK declaration appears once. Skipped operations have a reason in their manifest and no function. Open data counts operations referencing a Smithy Document or additional properties. Unmatched counts operations with at least one unhandled error rule. Both columns overlap the emitted total. A custom response decoder may still reject data outside its schema. See the project guide for protocol restrictions.

Modal uses one shared Blood gRPC package. Each counted method has a matching Distilled RPC path. The package exposes native Protobuf types and gRPC status errors. Additional methods in the schema mirror are excluded.

| Generator | Matched | Emitted | Skipped | Open data | Unmatched | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All** | 158,331 | 157,168 | 1,163 | 32,637 | 245 | 157,168 |
| acme | 12 | 0 | 12 | 0 | 0 | 0 |
| adyen | 30 | 30 | 0 | 0 | 0 | 30 |
| agent37 | 84 | 81 | 3 | 13 | 0 | 81 |
| anthropic | 426 | 168 | 258 | 8 | 0 | 168 |
| apache-superset | 372 | 372 | 0 | 155 | 0 | 372 |
| archil | 50 | 50 | 0 | 0 | 0 | 50 |
| argocd | 106 | 106 | 0 | 19 | 0 | 106 |
| attio | 108 | 108 | 0 | 39 | 0 | 108 |
| auth0 | 503 | 503 | 0 | 209 | 4 | 503 |
| aws | 20,725 | 20,376 | 349 | 272 | 0 | 20,376 |
| axiom | 94 | 94 | 0 | 6 | 0 | 94 |
| azure | 15,873 | 15,662 | 211 | 1,910 | 0 | 15,662 |
| bitbucket | 275 | 275 | 0 | 167 | 0 | 275 |
| bluesky | 359 | 359 | 0 | 153 | 0 | 359 |
| boat-dev | 134 | 131 | 3 | 11 | 0 | 131 |
| boxd | 155 | 142 | 13 | 0 | 0 | 142 |
| braintrust | 162 | 162 | 0 | 65 | 0 | 162 |
| browserbase | 80 | 80 | 0 | 21 | 0 | 80 |
| celld | 22 | 22 | 0 | 5 | 3 | 22 |
| chronosphere | 149 | 149 | 0 | 34 | 0 | 149 |
| circleci | 263 | 263 | 0 | 48 | 0 | 263 |
| clawhub | 34 | 34 | 0 | 9 | 0 | 34 |
| clerk | 324 | 324 | 0 | 107 | 0 | 324 |
| clickhouse-cloud | 225 | 225 | 0 | 19 | 0 | 225 |
| cloudflare | 3,896 | 3,874 | 22 | 663 | 0 | 3,874 |
| clowder | 25 | 25 | 0 | 3 | 0 | 25 |
| coinbase | 194 | 194 | 0 | 43 | 0 | 194 |
| coinflow | 212 | 212 | 0 | 61 | 0 | 212 |
| convex | 92 | 92 | 0 | 22 | 0 | 92 |
| coolify | 330 | 330 | 0 | 41 | 0 | 330 |
| customerio | 168 | 168 | 0 | 32 | 0 | 168 |
| datadog | 2,063 | 2,063 | 0 | 437 | 0 | 2,063 |
| daytona-v2 | 300 | 300 | 0 | 5 | 0 | 300 |
| daytona | 288 | 288 | 0 | 22 | 6 | 288 |
| dev-to | 164 | 162 | 2 | 18 | 0 | 162 |
| digitalocean | 998 | 998 | 0 | 170 | 2 | 998 |
| discord | 250 | 247 | 3 | 39 | 0 | 247 |
| docker | 106 | 106 | 0 | 18 | 0 | 106 |
| dokploy | 700 | 700 | 0 | 700 | 0 | 700 |
| doppler | 144 | 144 | 0 | 24 | 0 | 144 |
| e2b | 102 | 100 | 2 | 3 | 0 | 100 |
| elasticsearch | 848 | 842 | 6 | 414 | 0 | 842 |
| entire | 529 | 529 | 0 | 245 | 0 | 529 |
| exa | 72 | 72 | 0 | 13 | 0 | 72 |
| executor | 124 | 124 | 0 | 46 | 0 | 124 |
| fly-io | 178 | 178 | 0 | 19 | 55 | 178 |
| forgejo | 496 | 496 | 0 | 29 | 0 | 496 |
| gcp | 31,648 | 31,576 | 72 | 13,481 | 9 | 31,576 |
| github | 1,258 | 1,258 | 0 | 239 | 0 | 1,258 |
| grafana-cloud | 55 | 55 | 0 | 18 | 0 | 55 |
| grafana | 254 | 254 | 0 | 53 | 0 | 254 |
| growthbook | 475 | 471 | 4 | 220 | 0 | 471 |
| gusto | 327 | 327 | 0 | 21 | 0 | 327 |
| hetzner | 178 | 178 | 0 | 2 | 0 | 178 |
| hostinger | 572 | 572 | 0 | 28 | 0 | 572 |
| huggingface | 397 | 397 | 0 | 52 | 0 | 397 |
| hydradb | 51 | 51 | 0 | 15 | 0 | 51 |
| iceberg | 34 | 34 | 0 | 6 | 0 | 34 |
| infisical | 2,714 | 2,714 | 0 | 601 | 0 | 2,714 |
| inngest | 92 | 92 | 0 | 23 | 0 | 92 |
| intercom | 238 | 238 | 0 | 57 | 0 | 238 |
| jira | 602 | 601 | 1 | 307 | 0 | 601 |
| kubernetes | 1,163 | 1,163 | 0 | 907 | 0 | 1,163 |
| launchdarkly | 395 | 395 | 0 | 204 | 0 | 395 |
| limrun | 75 | 75 | 0 | 4 | 5 | 75 |
| line | 111 | 111 | 0 | 4 | 0 | 111 |
| linkedin | 333 | 333 | 0 | 202 | 0 | 333 |
| mailchimp | 393 | 393 | 0 | 72 | 0 | 393 |
| mastodon | 235 | 235 | 0 | 31 | 0 | 235 |
| mcp-registry | 32 | 32 | 0 | 16 | 0 | 32 |
| meilisearch | 147 | 147 | 0 | 27 | 0 | 147 |
| mercury | 152 | 152 | 0 | 112 | 0 | 152 |
| meta-business | 1,550 | 1,549 | 1 | 1,219 | 0 | 1,549 |
| meta-threads | 29 | 29 | 0 | 12 | 0 | 29 |
| metabase | 728 | 662 | 66 | 47 | 0 | 662 |
| microsoft-graph | 18,154 | 18,154 | 0 | 1,117 | 0 | 18,154 |
| modal | 322 | 322 | 0 | 0 | 0 | 322 |
| modrinth | 76 | 76 | 0 | 13 | 0 | 76 |
| mollie | 151 | 151 | 0 | 46 | 0 | 151 |
| mongodb-atlas | 489 | 473 | 16 | 28 | 0 | 473 |
| motherduck | 61 | 61 | 0 | 18 | 6 | 61 |
| multica | 487 | 487 | 0 | 95 | 0 | 487 |
| mux | 143 | 143 | 0 | 12 | 0 | 143 |
| n8n | 192 | 192 | 0 | 39 | 0 | 192 |
| namespacelabs | 192 | 164 | 28 | 0 | 0 | 164 |
| neon | 181 | 181 | 0 | 8 | 0 | 181 |
| netbird | 231 | 231 | 0 | 35 | 0 | 231 |
| notion | 66 | 66 | 0 | 48 | 0 | 66 |
| npm | 33 | 33 | 0 | 3 | 0 | 33 |
| okta | 722 | 722 | 0 | 406 | 0 | 722 |
| onepassword | 33 | 33 | 0 | 1 | 0 | 33 |
| opencode | 214 | 214 | 0 | 59 | 0 | 214 |
| opensearch | 671 | 671 | 0 | 389 | 0 | 671 |
| ovh | 4,746 | 4,746 | 0 | 0 | 0 | 4,746 |
| paypal | 115 | 115 | 0 | 35 | 0 | 115 |
| pinterest | 322 | 322 | 0 | 45 | 0 | 322 |
| plaid | 303 | 303 | 0 | 292 | 0 | 303 |
| planetscale | 336 | 336 | 0 | 79 | 0 | 336 |
| polar | 193 | 193 | 0 | 80 | 0 | 193 |
| polymarket | 225 | 225 | 0 | 9 | 0 | 225 |
| porkbun | 196 | 196 | 0 | 40 | 0 | 196 |
| posthog | 2,954 | 2,954 | 0 | 1,225 | 0 | 2,954 |
| prisma | 133 | 133 | 0 | 9 | 0 | 133 |
| proxmox | 716 | 710 | 6 | 130 | 155 | 710 |
| questrade | 25 | 25 | 0 | 6 | 0 | 25 |
| reddit | 103 | 103 | 0 | 41 | 0 | 103 |
| redis-cloud | 174 | 174 | 0 | 57 | 0 | 174 |
| remote | 311 | 311 | 0 | 76 | 0 | 311 |
| render | 267 | 267 | 0 | 8 | 0 | 267 |
| resend | 141 | 141 | 0 | 14 | 0 | 141 |
| revenuecat | 161 | 161 | 0 | 89 | 0 | 161 |
| rivet | 19 | 19 | 0 | 9 | 0 | 19 |
| s2 | 28 | 28 | 0 | 11 | 0 | 28 |
| scaleway | 1,601 | 1,601 | 0 | 275 | 0 | 1,601 |
| sentry | 293 | 293 | 0 | 82 | 0 | 293 |
| shotstack | 23 | 23 | 0 | 13 | 0 | 23 |
| slack | 384 | 384 | 0 | 159 | 0 | 384 |
| snapchat | 248 | 248 | 0 | 164 | 0 | 248 |
| spacetimedb | 21 | 21 | 0 | 7 | 0 | 21 |
| sproutboat | 39 | 39 | 0 | 13 | 0 | 39 |
| squarespace | 53 | 53 | 0 | 7 | 0 | 53 |
| stackit | 1,054 | 1,054 | 0 | 149 | 0 | 1,054 |
| starburst-galaxy | 205 | 205 | 0 | 1 | 0 | 205 |
| steel | 72 | 72 | 0 | 18 | 0 | 72 |
| stripe | 651 | 651 | 0 | 292 | 0 | 651 |
| supabase | 171 | 171 | 0 | 32 | 0 | 171 |
| surrealdb | 16 | 16 | 0 | 6 | 0 | 16 |
| tailscale | 93 | 93 | 0 | 3 | 0 | 93 |
| technitium | 127 | 127 | 0 | 14 | 0 | 127 |
| telegram | 194 | 164 | 30 | 24 | 0 | 164 |
| temporal | 104 | 104 | 0 | 76 | 0 | 104 |
| tencentcloud | 15,497 | 15,497 | 0 | 0 | 0 | 15,497 |
| tiktok-business | 209 | 209 | 0 | 202 | 0 | 209 |
| tinybird | 66 | 66 | 0 | 61 | 0 | 66 |
| trigger-dev | 88 | 88 | 0 | 25 | 0 | 88 |
| turbopuffer | 16 | 16 | 0 | 15 | 0 | 16 |
| turso | 53 | 53 | 0 | 1 | 0 | 53 |
| twitch | 150 | 150 | 0 | 3 | 0 | 150 |
| typesense | 79 | 79 | 0 | 19 | 0 | 79 |
| unifi | 192 | 191 | 1 | 42 | 0 | 191 |
| unkey | 136 | 136 | 0 | 38 | 0 | 136 |
| vanta | 435 | 435 | 0 | 8 | 0 | 435 |
| vercel | 491 | 491 | 0 | 152 | 0 | 491 |
| verified | 193 | 193 | 0 | 61 | 0 | 193 |
| viber | 7 | 7 | 0 | 0 | 0 | 7 |
| wechat | 196 | 195 | 1 | 6 | 0 | 195 |
| whatsapp | 111 | 110 | 1 | 7 | 0 | 110 |
| whop | 540 | 540 | 0 | 196 | 0 | 540 |
| workos | 304 | 304 | 0 | 23 | 0 | 304 |
| x | 275 | 260 | 15 | 73 | 0 | 260 |
| xata | 80 | 80 | 0 | 7 | 0 | 80 |
| yandex-cloud | 2,192 | 2,158 | 34 | 1,254 | 0 | 2,158 |
| zendesk | 693 | 690 | 3 | 220 | 0 | 690 |
| zerossl | 11 | 11 | 0 | 0 | 0 | 11 |

## First reason for each skipped operation

| Reason | Operations |
| --- | ---: |
| non-scalar delimited parameter | 260 |
| AWS S3 endpoint and signing | 212 |
| binary data | 178 |
| non-JSON media | 168 |
| indistinguishable union payloads | 73 |
| AWS event or byte stream | 47 |
| custom credentials | 37 |
| AWS endpoint discovery | 32 |
| streaming | 25 |
| unbounded recursive union | 16 |
| AWS REST-JSON reserved header | 15 |
| ACME JWS | 12 |
| unmatched path label | 10 |
| unsupported binding smithy.api#httpQueryParams | 10 |
| AWS signing scheme | 8 |
| missing path label | 7 |
| AWS REST-JSON checksum or payload override | 6 |
| complex URL or header parameter | 6 |
| unbound read argument | 6 |
| AWS endpoint prefix | 5 |
| AWS operation shape name | 4 |
| AWS unsupported timestamp member override | 4 |
| invalid response header name | 4 |
| multipart whole-body upload | 4 |
| unsupported binding com.distilled.discord#formDataFile | 3 |
| AWS REST-JSON encoded header | 2 |
| complex response header | 2 |
| duplicate JSON key | 2 |
| Glacier tree checksum | 2 |
| mixed body bindings | 1 |
| nonstandard route | 1 |
| request media | 1 |

## GraphQL

Composite results require a caller-provided selection and result type. Unknown inputs count schema paths explicitly declared unknown upstream. Unknown outputs count scalar roots declared unknown. These figures are separate from service operations.

| Client | Queries | Mutations | Selections | Unknown inputs | Unknown outputs | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| expo-eas | 57 | 88 | 145 | 11 | 0 | 145 |
| fly-io | 32 | 62 | 89 | 14 | 0 | 94 |
| github | 30 | 285 | 314 | 1 | 0 | 315 |
| hashnode | 13 | 11 | 24 | 0 | 0 | 24 |
| linear | 166 | 351 | 517 | 25 | 0 | 517 |
| railway | 172 | 272 | 279 | 34 | 4 | 444 |
