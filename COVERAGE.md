# Distilled development snapshot

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

Blood 0.0.19 checked 154,443 of 163,845 ordinary SDK operations (94.26%) plus 1,550 GraphQL roots. The source scan matched 3,925 service modules from 168 Smithy generators. A compiler check establishes that the generated code type-checks. It does not test the remote service, credentials or exact wire behavior.

## Service operations

Each SDK declaration appears once. Skipped operations have a reason in their manifest and no function. Open data counts operations referencing a Smithy Document or additional properties. Unmatched counts operations with at least one unhandled error rule. Both columns overlap the emitted total. A custom response decoder may still reject data outside its schema. See the project guide for protocol restrictions.

| Generator | Matched | Emitted | Skipped | Open data | Unmatched | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All** | 163,845 | 154,443 | 9,402 | 33,710 | 255 | 154,443 |
| acme | 12 | 0 | 12 | 0 | 0 | 0 |
| adyen | 30 | 30 | 0 | 0 | 0 | 30 |
| agent37 | 84 | 73 | 11 | 13 | 0 | 73 |
| anthropic | 457 | 457 | 0 | 37 | 0 | 457 |
| apache-superset | 385 | 385 | 0 | 164 | 0 | 385 |
| archil | 56 | 56 | 0 | 5 | 0 | 56 |
| argocd | 107 | 107 | 0 | 19 | 0 | 107 |
| attio | 108 | 108 | 0 | 39 | 0 | 108 |
| auth0 | 505 | 505 | 0 | 209 | 4 | 505 |
| aws | 20,828 | 14,893 | 5,935 | 241 | 0 | 14,893 |
| axiom | 94 | 93 | 1 | 6 | 0 | 93 |
| azure | 15,900 | 13,984 | 1,916 | 1,526 | 0 | 13,984 |
| bitbucket | 275 | 275 | 0 | 167 | 0 | 275 |
| bluesky | 359 | 359 | 0 | 153 | 0 | 359 |
| boat-dev | 149 | 146 | 3 | 11 | 0 | 146 |
| boxd | 159 | 146 | 13 | 0 | 0 | 146 |
| braintrust | 163 | 163 | 0 | 66 | 0 | 163 |
| browserbase | 93 | 93 | 0 | 21 | 0 | 93 |
| bunny | 326 | 321 | 5 | 25 | 7 | 321 |
| celld | 22 | 22 | 0 | 5 | 3 | 22 |
| chronosphere | 149 | 149 | 0 | 34 | 0 | 149 |
| circleci | 263 | 263 | 0 | 48 | 0 | 263 |
| clawhub | 34 | 34 | 0 | 9 | 0 | 34 |
| clerk | 331 | 328 | 3 | 106 | 0 | 328 |
| clickhouse-cloud | 231 | 231 | 0 | 19 | 0 | 231 |
| cloudflare | 3,908 | 3,870 | 38 | 661 | 0 | 3,870 |
| clowder | 25 | 25 | 0 | 3 | 0 | 25 |
| coinbase | 194 | 194 | 0 | 43 | 0 | 194 |
| coinflow | 215 | 215 | 0 | 59 | 0 | 215 |
| confluence | 260 | 260 | 0 | 65 | 0 | 260 |
| convex | 109 | 109 | 0 | 20 | 0 | 109 |
| coolify | 333 | 333 | 0 | 41 | 0 | 333 |
| customerio | 169 | 169 | 0 | 32 | 0 | 169 |
| datadog | 2,166 | 2,165 | 1 | 459 | 0 | 2,165 |
| daytona-v2 | 301 | 301 | 0 | 4 | 0 | 301 |
| daytona | 288 | 288 | 0 | 22 | 6 | 288 |
| dev-to | 164 | 162 | 2 | 18 | 0 | 162 |
| digitalocean | 1,023 | 1,015 | 8 | 169 | 2 | 1,015 |
| discord | 250 | 247 | 3 | 39 | 0 | 247 |
| docker | 106 | 106 | 0 | 18 | 0 | 106 |
| dokploy | 724 | 724 | 0 | 724 | 0 | 724 |
| doppler | 146 | 146 | 0 | 25 | 0 | 146 |
| dropbox | 224 | 209 | 15 | 5 | 0 | 209 |
| e2b | 102 | 100 | 2 | 3 | 0 | 100 |
| elasticsearch | 848 | 776 | 72 | 363 | 0 | 776 |
| entire | 580 | 576 | 4 | 243 | 0 | 576 |
| exa | 72 | 72 | 0 | 13 | 0 | 72 |
| executor | 143 | 141 | 2 | 52 | 0 | 141 |
| expo | 2 | 2 | 0 | 1 | 0 | 2 |
| fly-io | 184 | 183 | 1 | 21 | 58 | 183 |
| forgejo | 496 | 496 | 0 | 29 | 0 | 496 |
| github | 1,270 | 1,270 | 0 | 239 | 0 | 1,270 |
| gitlab | 1,959 | 1,954 | 5 | 700 | 0 | 1,954 |
| google | 31,686 | 31,614 | 72 | 13,511 | 9 | 31,614 |
| grafana-cloud | 55 | 55 | 0 | 16 | 0 | 55 |
| grafana | 865 | 797 | 68 | 448 | 0 | 797 |
| growthbook | 479 | 475 | 4 | 220 | 0 | 475 |
| gusto | 327 | 326 | 1 | 21 | 0 | 326 |
| hetzner | 178 | 178 | 0 | 2 | 0 | 178 |
| hostinger | 597 | 596 | 1 | 29 | 0 | 596 |
| huggingface | 410 | 410 | 0 | 52 | 0 | 410 |
| hydradb | 54 | 54 | 0 | 15 | 0 | 54 |
| iceberg | 34 | 34 | 0 | 6 | 0 | 34 |
| infisical | 2,768 | 2,667 | 101 | 602 | 0 | 2,667 |
| inngest | 100 | 100 | 0 | 25 | 0 | 100 |
| intercom | 238 | 237 | 1 | 57 | 0 | 237 |
| jira | 699 | 697 | 2 | 322 | 0 | 697 |
| kalshi | 204 | 204 | 0 | 41 | 0 | 204 |
| kubernetes | 1,163 | 1,023 | 140 | 767 | 0 | 1,023 |
| launchdarkly | 396 | 396 | 0 | 204 | 0 | 396 |
| limrun | 75 | 74 | 1 | 4 | 5 | 74 |
| line | 111 | 111 | 0 | 4 | 0 | 111 |
| linkedin | 333 | 143 | 190 | 67 | 0 | 143 |
| mailchimp | 393 | 393 | 0 | 72 | 0 | 393 |
| mastodon | 235 | 235 | 0 | 31 | 0 | 235 |
| mcp-registry | 32 | 32 | 0 | 16 | 0 | 32 |
| meilisearch | 147 | 147 | 0 | 27 | 0 | 147 |
| mercury | 159 | 159 | 0 | 116 | 0 | 159 |
| meta-business | 1,550 | 1,549 | 1 | 1,219 | 0 | 1,549 |
| meta-threads | 29 | 29 | 0 | 12 | 0 | 29 |
| metabase | 728 | 661 | 67 | 47 | 0 | 661 |
| microsoft-graph | 18,159 | 18,159 | 0 | 1,120 | 0 | 18,159 |
| modal | 326 | 0 | 326 | 0 | 0 | 0 |
| modrinth | 76 | 76 | 0 | 13 | 0 | 76 |
| mollie | 167 | 167 | 0 | 50 | 0 | 167 |
| mongodb-atlas | 490 | 473 | 17 | 28 | 0 | 473 |
| motherduck | 61 | 61 | 0 | 18 | 6 | 61 |
| multica | 487 | 487 | 0 | 95 | 0 | 487 |
| mux | 143 | 143 | 0 | 12 | 0 | 143 |
| n8n | 192 | 182 | 10 | 34 | 0 | 182 |
| namespacelabs | 192 | 164 | 28 | 0 | 0 | 164 |
| nanocode | 23 | 21 | 2 | 14 | 0 | 21 |
| neon | 181 | 181 | 0 | 8 | 0 | 181 |
| netbird | 231 | 231 | 0 | 35 | 0 | 231 |
| notion | 66 | 66 | 0 | 48 | 0 | 66 |
| npm | 33 | 33 | 0 | 3 | 0 | 33 |
| okta | 722 | 722 | 0 | 406 | 0 | 722 |
| onepassword | 33 | 33 | 0 | 1 | 0 | 33 |
| opencode | 213 | 202 | 11 | 57 | 0 | 202 |
| opensearch | 674 | 658 | 16 | 380 | 0 | 658 |
| ovh | 4,746 | 4,746 | 0 | 0 | 0 | 4,746 |
| paypal | 115 | 115 | 0 | 35 | 0 | 115 |
| pinterest | 322 | 321 | 1 | 45 | 0 | 321 |
| plaid | 305 | 305 | 0 | 293 | 0 | 305 |
| planetscale | 364 | 364 | 0 | 79 | 0 | 364 |
| polar | 205 | 205 | 0 | 82 | 0 | 205 |
| polymarket | 226 | 226 | 0 | 9 | 0 | 226 |
| porkbun | 196 | 196 | 0 | 40 | 0 | 196 |
| posthog | 3,028 | 3,027 | 1 | 1,237 | 0 | 3,027 |
| prisma | 134 | 133 | 1 | 9 | 0 | 133 |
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
| scaleway | 1,601 | 1,580 | 21 | 275 | 0 | 1,580 |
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
| tailscale | 95 | 92 | 3 | 2 | 0 | 92 |
| technitium | 127 | 127 | 0 | 14 | 0 | 127 |
| telegram | 194 | 164 | 30 | 24 | 0 | 164 |
| temporal | 104 | 104 | 0 | 76 | 0 | 104 |
| tencentcloud | 15,564 | 15,564 | 0 | 0 | 0 | 15,564 |
| ticketco | 183 | 183 | 0 | 37 | 0 | 183 |
| tiktok-business | 209 | 209 | 0 | 202 | 0 | 209 |
| tiktok | 36 | 36 | 0 | 5 | 0 | 36 |
| tinybird | 66 | 64 | 2 | 59 | 0 | 64 |
| trigger-dev | 88 | 88 | 0 | 25 | 0 | 88 |
| turbopuffer | 16 | 16 | 0 | 15 | 0 | 16 |
| turso | 53 | 53 | 0 | 1 | 0 | 53 |
| twitch | 150 | 150 | 0 | 3 | 0 | 150 |
| typesense | 79 | 79 | 0 | 19 | 0 | 79 |
| unifi | 193 | 34 | 159 | 21 | 0 | 34 |
| unkey | 136 | 136 | 0 | 38 | 0 | 136 |
| vanta | 441 | 441 | 0 | 8 | 0 | 441 |
| vercel | 536 | 528 | 8 | 159 | 0 | 528 |
| verified-inc | 21 | 21 | 0 | 10 | 0 | 21 |
| verified | 194 | 193 | 1 | 61 | 0 | 193 |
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
| AWS protocol other than JSON or REST-JSON | 2,715 |
| dynamic endpoint | 1,850 |
| AWS RPCv2 CBOR | 1,758 |
| AWS endpoint prefix | 630 |
| gRPC | 326 |
| AWS service-specific REST bindings | 260 |
| AWS REST-JSON explicit payload | 254 |
| non-JSON media | 213 |
| mixed body bindings | 210 |
| nonstandard route | 187 |
| binary data | 183 |
| unsupported binding distilled.protocols#stringEncoded | 181 |
| unbound read argument | 92 |
| LinkedIn REST.li | 82 |
| indistinguishable union payloads | 73 |
| timestamp binding | 67 |
| AWS signing scheme | 48 |
| AWS operation auth override | 47 |
| custom credentials | 37 |
| AWS endpoint discovery | 32 |
| streaming | 31 |
| AWS Query-compatible JSON | 23 |
| complex URL or header parameter | 23 |
| unbounded recursive union | 16 |
| ACME JWS | 12 |
| unmatched path label | 10 |
| AWS REST-JSON reserved header | 7 |
| missing path label | 7 |
| AWS REST-JSON checksum or payload override | 5 |
| unsupported binding smithy.api#httpQueryParams | 5 |
| AWS unsupported timestamp member override | 4 |
| multipart whole-body upload | 4 |
| unsupported binding com.distilled.discord#formDataFile | 3 |
| duplicate JSON key | 2 |
| AWS event or byte stream | 1 |
| complex response header | 1 |
| conflicting binary payload binding | 1 |
| non-scalar delimited parameter | 1 |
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
