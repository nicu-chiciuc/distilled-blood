# Distilled development snapshot

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

Blood 0.0.19 checked 162,980 of 163,845 ordinary SDK operations (99.47%) plus 1,550 GraphQL roots. The source scan matched 3,925 service modules from 168 Smithy generators. A compiler check establishes that the generated code type-checks. It does not test the remote service, credentials or exact wire behavior.

## Offline protocol checks

A separate Blood app passed 18 Google and Cloudflare tests from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed). It also passed 5 Google URL checks and native error checks. No live credentials were used.

Using the same generator on the pinned Smithy test services, 46 AWS Query and EC2 Query request comparisons and 41 response comparisons passed. 44 operation cases were skipped. These scenarios exercise shared protocol code and do not measure how many production operations work.

## Service operations

Each SDK declaration appears once. Skipped operations have a reason in their manifest and no function. Open data counts operations referencing a Smithy Document or additional properties. Unmatched counts operations with at least one unhandled error rule. Both columns overlap the emitted total. A custom response decoder may still reject data outside its schema. See the project guide for protocol restrictions.

Modal uses one shared Blood gRPC package. Each counted method has a matching Distilled RPC path. The package exposes native Protobuf types and gRPC status errors. Additional methods in the schema mirror are excluded.

| Generator | Matched | Emitted | Skipped | Open data | Unmatched | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All** | 163,845 | 162,980 | 865 | 34,543 | 255 | 162,980 |
| acme | 12 | 0 | 12 | 0 | 0 | 0 |
| adyen | 30 | 30 | 0 | 0 | 0 | 30 |
| agent37 | 84 | 81 | 3 | 13 | 0 | 81 |
| anthropic | 457 | 457 | 0 | 37 | 0 | 457 |
| apache-superset | 385 | 385 | 0 | 164 | 0 | 385 |
| archil | 56 | 56 | 0 | 5 | 0 | 56 |
| argocd | 107 | 107 | 0 | 19 | 0 | 107 |
| attio | 108 | 108 | 0 | 39 | 0 | 108 |
| auth0 | 505 | 505 | 0 | 209 | 4 | 505 |
| aws | 20,828 | 20,479 | 349 | 273 | 0 | 20,479 |
| axiom | 94 | 94 | 0 | 6 | 0 | 94 |
| azure | 15,900 | 15,689 | 211 | 1,861 | 0 | 15,689 |
| bitbucket | 275 | 275 | 0 | 167 | 0 | 275 |
| bluesky | 359 | 359 | 0 | 153 | 0 | 359 |
| boat-dev | 149 | 146 | 3 | 11 | 0 | 146 |
| boxd | 159 | 146 | 13 | 0 | 0 | 146 |
| braintrust | 163 | 163 | 0 | 66 | 0 | 163 |
| browserbase | 93 | 93 | 0 | 21 | 0 | 93 |
| bunny | 326 | 324 | 2 | 25 | 7 | 324 |
| celld | 22 | 22 | 0 | 5 | 3 | 22 |
| chronosphere | 149 | 149 | 0 | 34 | 0 | 149 |
| circleci | 263 | 263 | 0 | 48 | 0 | 263 |
| clawhub | 34 | 34 | 0 | 9 | 0 | 34 |
| clerk | 331 | 331 | 0 | 107 | 0 | 331 |
| clickhouse-cloud | 231 | 231 | 0 | 19 | 0 | 231 |
| cloudflare | 3,908 | 3,887 | 21 | 664 | 0 | 3,887 |
| clowder | 25 | 25 | 0 | 3 | 0 | 25 |
| coinbase | 194 | 194 | 0 | 43 | 0 | 194 |
| coinflow | 215 | 215 | 0 | 59 | 0 | 215 |
| confluence | 260 | 260 | 0 | 65 | 0 | 260 |
| convex | 109 | 109 | 0 | 20 | 0 | 109 |
| coolify | 333 | 333 | 0 | 41 | 0 | 333 |
| customerio | 169 | 169 | 0 | 32 | 0 | 169 |
| datadog | 2,166 | 2,166 | 0 | 459 | 0 | 2,166 |
| daytona-v2 | 301 | 301 | 0 | 4 | 0 | 301 |
| daytona | 288 | 288 | 0 | 22 | 6 | 288 |
| dev-to | 164 | 162 | 2 | 18 | 0 | 162 |
| digitalocean | 1,023 | 1,023 | 0 | 175 | 2 | 1,023 |
| discord | 250 | 247 | 3 | 39 | 0 | 247 |
| docker | 106 | 106 | 0 | 18 | 0 | 106 |
| dokploy | 724 | 724 | 0 | 724 | 0 | 724 |
| doppler | 146 | 146 | 0 | 25 | 0 | 146 |
| dropbox | 224 | 209 | 15 | 5 | 0 | 209 |
| e2b | 102 | 100 | 2 | 3 | 0 | 100 |
| elasticsearch | 848 | 842 | 6 | 414 | 0 | 842 |
| entire | 580 | 580 | 0 | 245 | 0 | 580 |
| exa | 72 | 72 | 0 | 13 | 0 | 72 |
| executor | 143 | 143 | 0 | 53 | 0 | 143 |
| expo | 2 | 2 | 0 | 1 | 0 | 2 |
| fly-io | 184 | 183 | 1 | 21 | 58 | 183 |
| forgejo | 496 | 496 | 0 | 29 | 0 | 496 |
| github | 1,270 | 1,270 | 0 | 239 | 0 | 1,270 |
| gitlab | 1,959 | 1,954 | 5 | 700 | 0 | 1,954 |
| google | 31,686 | 31,685 | 1 | 13,525 | 9 | 31,685 |
| grafana-cloud | 55 | 55 | 0 | 16 | 0 | 55 |
| grafana | 865 | 865 | 0 | 516 | 0 | 865 |
| growthbook | 479 | 475 | 4 | 220 | 0 | 475 |
| gusto | 327 | 327 | 0 | 21 | 0 | 327 |
| hetzner | 178 | 178 | 0 | 2 | 0 | 178 |
| hostinger | 597 | 597 | 0 | 29 | 0 | 597 |
| huggingface | 410 | 410 | 0 | 52 | 0 | 410 |
| hydradb | 54 | 54 | 0 | 15 | 0 | 54 |
| iceberg | 34 | 34 | 0 | 6 | 0 | 34 |
| infisical | 2,768 | 2,768 | 0 | 607 | 0 | 2,768 |
| inngest | 100 | 100 | 0 | 25 | 0 | 100 |
| intercom | 238 | 238 | 0 | 57 | 0 | 238 |
| jira | 699 | 698 | 1 | 322 | 0 | 698 |
| kalshi | 204 | 204 | 0 | 41 | 0 | 204 |
| kubernetes | 1,163 | 1,163 | 0 | 907 | 0 | 1,163 |
| launchdarkly | 396 | 396 | 0 | 204 | 0 | 396 |
| limrun | 75 | 75 | 0 | 4 | 5 | 75 |
| line | 111 | 111 | 0 | 4 | 0 | 111 |
| linkedin | 333 | 333 | 0 | 202 | 0 | 333 |
| mailchimp | 393 | 393 | 0 | 72 | 0 | 393 |
| mastodon | 235 | 235 | 0 | 31 | 0 | 235 |
| mcp-registry | 32 | 32 | 0 | 16 | 0 | 32 |
| meilisearch | 147 | 147 | 0 | 27 | 0 | 147 |
| mercury | 159 | 159 | 0 | 116 | 0 | 159 |
| meta-business | 1,550 | 1,549 | 1 | 1,219 | 0 | 1,549 |
| meta-threads | 29 | 29 | 0 | 12 | 0 | 29 |
| metabase | 728 | 662 | 66 | 47 | 0 | 662 |
| microsoft-graph | 18,159 | 18,159 | 0 | 1,120 | 0 | 18,159 |
| modal | 326 | 326 | 0 | 0 | 0 | 326 |
| modrinth | 76 | 76 | 0 | 13 | 0 | 76 |
| mollie | 167 | 167 | 0 | 50 | 0 | 167 |
| mongodb-atlas | 490 | 474 | 16 | 28 | 0 | 474 |
| motherduck | 61 | 61 | 0 | 18 | 6 | 61 |
| multica | 487 | 487 | 0 | 95 | 0 | 487 |
| mux | 143 | 143 | 0 | 12 | 0 | 143 |
| n8n | 192 | 192 | 0 | 39 | 0 | 192 |
| namespacelabs | 192 | 164 | 28 | 0 | 0 | 164 |
| nanocode | 23 | 21 | 2 | 14 | 0 | 21 |
| neon | 181 | 181 | 0 | 8 | 0 | 181 |
| netbird | 231 | 231 | 0 | 35 | 0 | 231 |
| notion | 66 | 66 | 0 | 48 | 0 | 66 |
| npm | 33 | 33 | 0 | 3 | 0 | 33 |
| okta | 722 | 722 | 0 | 406 | 0 | 722 |
| onepassword | 33 | 33 | 0 | 1 | 0 | 33 |
| opencode | 213 | 211 | 2 | 60 | 0 | 211 |
| opensearch | 674 | 674 | 0 | 389 | 0 | 674 |
| ovh | 4,746 | 4,746 | 0 | 0 | 0 | 4,746 |
| paypal | 115 | 115 | 0 | 35 | 0 | 115 |
| pinterest | 322 | 321 | 1 | 45 | 0 | 321 |
| plaid | 305 | 305 | 0 | 293 | 0 | 305 |
| planetscale | 364 | 364 | 0 | 79 | 0 | 364 |
| polar | 205 | 205 | 0 | 82 | 0 | 205 |
| polymarket | 226 | 226 | 0 | 9 | 0 | 226 |
| porkbun | 196 | 196 | 0 | 40 | 0 | 196 |
| posthog | 3,028 | 3,028 | 0 | 1,238 | 0 | 3,028 |
| prisma | 134 | 134 | 0 | 9 | 0 | 134 |
| proxmox | 716 | 710 | 6 | 130 | 155 | 710 |
| questrade | 26 | 26 | 0 | 6 | 0 | 26 |
| radar | 54 | 54 | 0 | 45 | 0 | 54 |
| reddit | 103 | 103 | 0 | 41 | 0 | 103 |
| redis-cloud | 174 | 174 | 0 | 57 | 0 | 174 |
| remote | 311 | 311 | 0 | 76 | 0 | 311 |
| render | 271 | 271 | 0 | 8 | 0 | 271 |
| resend | 142 | 142 | 0 | 14 | 0 | 142 |
| revenuecat | 167 | 167 | 0 | 89 | 0 | 167 |
| rivet | 19 | 19 | 0 | 9 | 0 | 19 |
| runreveal | 264 | 264 | 0 | 173 | 0 | 264 |
| s2 | 28 | 25 | 3 | 11 | 0 | 25 |
| scaleway | 1,601 | 1,601 | 0 | 275 | 0 | 1,601 |
| sentry | 293 | 293 | 0 | 82 | 0 | 293 |
| shotstack | 23 | 23 | 0 | 13 | 0 | 23 |
| slack | 384 | 384 | 0 | 159 | 0 | 384 |
| snapchat | 248 | 248 | 0 | 164 | 0 | 248 |
| spacetimedb | 21 | 21 | 0 | 7 | 0 | 21 |
| sproutboat | 40 | 39 | 1 | 13 | 0 | 39 |
| squarespace | 53 | 53 | 0 | 7 | 0 | 53 |
| stackit | 1,055 | 1,055 | 0 | 149 | 0 | 1,055 |
| starburst-galaxy | 213 | 213 | 0 | 1 | 0 | 213 |
| steel | 72 | 72 | 0 | 18 | 0 | 72 |
| stripe | 682 | 682 | 0 | 268 | 0 | 682 |
| supabase | 172 | 172 | 0 | 32 | 0 | 172 |
| surrealdb-cloud | 61 | 61 | 0 | 10 | 0 | 61 |
| surrealdb | 16 | 16 | 0 | 6 | 0 | 16 |
| tailscale | 95 | 95 | 0 | 2 | 0 | 95 |
| technitium | 127 | 127 | 0 | 14 | 0 | 127 |
| telegram | 194 | 164 | 30 | 24 | 0 | 164 |
| temporal | 104 | 104 | 0 | 76 | 0 | 104 |
| tencentcloud | 15,564 | 15,564 | 0 | 0 | 0 | 15,564 |
| ticketco | 183 | 183 | 0 | 37 | 0 | 183 |
| tiktok-business | 209 | 209 | 0 | 202 | 0 | 209 |
| tiktok | 36 | 36 | 0 | 5 | 0 | 36 |
| tinybird | 66 | 66 | 0 | 61 | 0 | 66 |
| trigger-dev | 88 | 88 | 0 | 25 | 0 | 88 |
| turbopuffer | 16 | 16 | 0 | 15 | 0 | 16 |
| turso | 53 | 53 | 0 | 1 | 0 | 53 |
| twitch | 150 | 150 | 0 | 3 | 0 | 150 |
| typesense | 79 | 79 | 0 | 19 | 0 | 79 |
| unifi | 193 | 192 | 1 | 40 | 0 | 192 |
| unkey | 136 | 136 | 0 | 38 | 0 | 136 |
| vanta | 441 | 441 | 0 | 8 | 0 | 441 |
| vercel | 536 | 536 | 0 | 160 | 0 | 536 |
| verified-inc | 21 | 21 | 0 | 10 | 0 | 21 |
| verified | 194 | 194 | 0 | 61 | 0 | 194 |
| viber | 7 | 7 | 0 | 0 | 0 | 7 |
| wechat | 196 | 195 | 1 | 6 | 0 | 195 |
| whatsapp | 111 | 110 | 1 | 7 | 0 | 110 |
| whop | 545 | 545 | 0 | 200 | 0 | 545 |
| workos | 305 | 305 | 0 | 23 | 0 | 305 |
| x-ads | 191 | 191 | 0 | 183 | 0 | 191 |
| x | 282 | 267 | 15 | 72 | 0 | 267 |
| xata | 80 | 80 | 0 | 7 | 0 | 80 |
| yandex-cloud | 2,192 | 2,158 | 34 | 1,254 | 0 | 2,158 |
| zendesk | 695 | 692 | 3 | 218 | 0 | 692 |
| zerossl | 11 | 11 | 0 | 0 | 0 | 11 |

## First reason for each skipped operation

| Reason | Operations |
| --- | ---: |
| AWS S3 endpoint and signing | 212 |
| non-JSON media | 168 |
| binary data | 112 |
| indistinguishable union payloads | 73 |
| AWS event or byte stream | 47 |
| custom credentials | 37 |
| AWS endpoint discovery | 32 |
| streaming | 31 |
| complex URL or header parameter | 23 |
| unbounded recursive union | 16 |
| AWS REST-JSON reserved header | 15 |
| ACME JWS | 12 |
| unmatched path label | 10 |
| unsupported binding smithy.api#httpQueryParams | 10 |
| AWS signing scheme | 8 |
| missing path label | 7 |
| AWS REST-JSON checksum or payload override | 6 |
| unbound read argument | 6 |
| AWS endpoint prefix | 5 |
| AWS operation shape name | 4 |
| AWS unsupported timestamp member override | 4 |
| invalid response header name | 4 |
| multipart whole-body upload | 4 |
| non-scalar delimited parameter | 3 |
| unsupported binding com.distilled.discord#formDataFile | 3 |
| AWS REST-JSON encoded header | 2 |
| complex response header | 2 |
| duplicate JSON key | 2 |
| Glacier tree checksum | 2 |
| mixed body bindings | 2 |
| conflicting binary payload binding | 1 |
| nonstandard route | 1 |
| request media | 1 |

## GraphQL

Composite results require a caller-provided selection and result type. Unknown inputs count schema paths explicitly declared unknown upstream. Unknown outputs count scalar roots declared unknown. These figures are separate from service operations.

| Client | Queries | Mutations | Selections | Unknown inputs | Unknown outputs | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| expo | 57 | 93 | 150 | 11 | 0 | 150 |
| fly-io | 32 | 62 | 89 | 13 | 0 | 94 |
| github | 30 | 285 | 314 | 1 | 0 | 315 |
| hashnode | 13 | 11 | 24 | 0 | 0 | 24 |
| linear | 166 | 351 | 517 | 25 | 0 | 517 |
| railway | 174 | 276 | 281 | 40 | 5 | 450 |
