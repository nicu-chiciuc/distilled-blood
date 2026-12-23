# Published Distilled release

Generated from [Distilled v1.0.0-rc.24](https://github.com/alchemy-run/distilled/tree/f0c442f793370b1e3f27086ac04277e28acaa425).

Blood 0.0.19 checked 139,183 of 158,331 ordinary SDK operations (87.91%) plus 1,539 GraphQL roots. The source scan matched 3,649 service modules from 154 Smithy generators. A compiler check establishes that the generated code type-checks. It does not test the remote service, credentials or exact wire behavior.

## Service operations

Each SDK declaration appears once. Skipped operations have a reason in their manifest and no function. Open data counts operations referencing a Smithy Document or additional properties. Unmatched counts operations with at least one unhandled error rule. Both columns overlap the emitted total. A custom response decoder may still reject data outside its schema. See the project guide for protocol restrictions.

| Generator | Matched | Emitted | Skipped | Open data | Unmatched | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All** | 158,331 | 139,183 | 19,148 | 31,641 | 243 | 139,183 |
| acme | 12 | 0 | 12 | 0 | 0 | 0 |
| adyen | 30 | 30 | 0 | 0 | 0 | 30 |
| agent37 | 84 | 73 | 11 | 13 | 0 | 73 |
| anthropic | 426 | 163 | 263 | 8 | 0 | 163 |
| apache-superset | 372 | 362 | 10 | 155 | 0 | 362 |
| archil | 50 | 50 | 0 | 0 | 0 | 50 |
| argocd | 106 | 106 | 0 | 19 | 0 | 106 |
| attio | 108 | 107 | 1 | 39 | 0 | 107 |
| auth0 | 503 | 502 | 1 | 208 | 4 | 502 |
| aws | 20,725 | 5,462 | 15,263 | 59 | 0 | 5,462 |
| axiom | 94 | 93 | 1 | 6 | 0 | 93 |
| azure | 15,873 | 13,982 | 1,891 | 1,575 | 0 | 13,982 |
| bitbucket | 275 | 275 | 0 | 167 | 0 | 275 |
| bluesky | 359 | 346 | 13 | 153 | 0 | 346 |
| boat-dev | 134 | 131 | 3 | 11 | 0 | 131 |
| boxd | 155 | 142 | 13 | 0 | 0 | 142 |
| braintrust | 162 | 162 | 0 | 65 | 0 | 162 |
| browserbase | 80 | 77 | 3 | 21 | 0 | 77 |
| celld | 22 | 22 | 0 | 5 | 3 | 22 |
| chronosphere | 149 | 149 | 0 | 34 | 0 | 149 |
| circleci | 263 | 255 | 8 | 48 | 0 | 255 |
| clawhub | 34 | 29 | 5 | 9 | 0 | 29 |
| clerk | 324 | 315 | 9 | 103 | 0 | 315 |
| clickhouse-cloud | 225 | 225 | 0 | 19 | 0 | 225 |
| cloudflare | 3,896 | 3,805 | 91 | 646 | 0 | 3,805 |
| clowder | 25 | 25 | 0 | 3 | 0 | 25 |
| coinbase | 194 | 194 | 0 | 43 | 0 | 194 |
| coinflow | 212 | 210 | 2 | 60 | 0 | 210 |
| convex | 92 | 92 | 0 | 22 | 0 | 92 |
| coolify | 330 | 330 | 0 | 41 | 0 | 330 |
| customerio | 168 | 167 | 1 | 32 | 0 | 167 |
| datadog | 2,063 | 2,057 | 6 | 437 | 0 | 2,057 |
| daytona-v2 | 300 | 295 | 5 | 5 | 0 | 295 |
| daytona | 288 | 285 | 3 | 22 | 6 | 285 |
| dev-to | 164 | 161 | 3 | 18 | 0 | 161 |
| digitalocean | 998 | 989 | 9 | 164 | 2 | 989 |
| discord | 250 | 245 | 5 | 37 | 0 | 245 |
| docker | 106 | 106 | 0 | 18 | 0 | 106 |
| dokploy | 700 | 698 | 2 | 698 | 0 | 698 |
| doppler | 144 | 144 | 0 | 24 | 0 | 144 |
| e2b | 102 | 97 | 5 | 3 | 0 | 97 |
| elasticsearch | 848 | 776 | 72 | 363 | 0 | 776 |
| entire | 529 | 526 | 3 | 243 | 0 | 526 |
| exa | 72 | 72 | 0 | 13 | 0 | 72 |
| executor | 124 | 123 | 1 | 46 | 0 | 123 |
| fly-io | 178 | 176 | 2 | 19 | 53 | 176 |
| forgejo | 496 | 496 | 0 | 29 | 0 | 496 |
| gcp | 31,648 | 31,576 | 72 | 13,481 | 9 | 31,576 |
| github | 1,258 | 1,258 | 0 | 239 | 0 | 1,258 |
| grafana-cloud | 55 | 55 | 0 | 18 | 0 | 55 |
| grafana | 254 | 254 | 0 | 53 | 0 | 254 |
| growthbook | 475 | 471 | 4 | 220 | 0 | 471 |
| gusto | 327 | 325 | 2 | 21 | 0 | 325 |
| hetzner | 178 | 178 | 0 | 2 | 0 | 178 |
| hostinger | 572 | 570 | 2 | 28 | 0 | 570 |
| huggingface | 397 | 397 | 0 | 52 | 0 | 397 |
| hydradb | 51 | 50 | 1 | 15 | 0 | 50 |
| iceberg | 34 | 34 | 0 | 6 | 0 | 34 |
| infisical | 2,714 | 2,613 | 101 | 596 | 0 | 2,613 |
| inngest | 92 | 92 | 0 | 23 | 0 | 92 |
| intercom | 238 | 237 | 1 | 57 | 0 | 237 |
| jira | 602 | 598 | 4 | 306 | 0 | 598 |
| kubernetes | 1,163 | 1,023 | 140 | 767 | 0 | 1,023 |
| launchdarkly | 395 | 393 | 2 | 204 | 0 | 393 |
| limrun | 75 | 71 | 4 | 4 | 5 | 71 |
| line | 111 | 105 | 6 | 4 | 0 | 105 |
| linkedin | 333 | 143 | 190 | 67 | 0 | 143 |
| mailchimp | 393 | 393 | 0 | 72 | 0 | 393 |
| mastodon | 235 | 231 | 4 | 29 | 0 | 231 |
| mcp-registry | 32 | 32 | 0 | 16 | 0 | 32 |
| meilisearch | 147 | 147 | 0 | 27 | 0 | 147 |
| mercury | 152 | 150 | 2 | 112 | 0 | 150 |
| meta-business | 1,550 | 1,522 | 28 | 1,195 | 0 | 1,522 |
| meta-threads | 29 | 29 | 0 | 12 | 0 | 29 |
| metabase | 728 | 654 | 74 | 47 | 0 | 654 |
| microsoft-graph | 18,154 | 18,154 | 0 | 1,117 | 0 | 18,154 |
| modal | 322 | 0 | 322 | 0 | 0 | 0 |
| modrinth | 76 | 73 | 3 | 10 | 0 | 73 |
| mollie | 151 | 150 | 1 | 46 | 0 | 150 |
| mongodb-atlas | 489 | 472 | 17 | 28 | 0 | 472 |
| motherduck | 61 | 61 | 0 | 18 | 6 | 61 |
| multica | 487 | 487 | 0 | 95 | 0 | 487 |
| mux | 143 | 143 | 0 | 12 | 0 | 143 |
| n8n | 192 | 179 | 13 | 34 | 0 | 179 |
| namespacelabs | 192 | 164 | 28 | 0 | 0 | 164 |
| neon | 181 | 179 | 2 | 8 | 0 | 179 |
| netbird | 231 | 231 | 0 | 35 | 0 | 231 |
| notion | 66 | 64 | 2 | 46 | 0 | 64 |
| npm | 33 | 32 | 1 | 3 | 0 | 32 |
| okta | 722 | 718 | 4 | 406 | 0 | 718 |
| onepassword | 33 | 33 | 0 | 1 | 0 | 33 |
| opencode | 214 | 206 | 8 | 57 | 0 | 206 |
| opensearch | 671 | 655 | 16 | 380 | 0 | 655 |
| ovh | 4,746 | 4,746 | 0 | 0 | 0 | 4,746 |
| paypal | 115 | 109 | 6 | 35 | 0 | 109 |
| pinterest | 322 | 322 | 0 | 45 | 0 | 322 |
| plaid | 303 | 303 | 0 | 292 | 0 | 303 |
| planetscale | 336 | 336 | 0 | 79 | 0 | 336 |
| polar | 193 | 193 | 0 | 80 | 0 | 193 |
| polymarket | 225 | 225 | 0 | 9 | 0 | 225 |
| porkbun | 196 | 196 | 0 | 40 | 0 | 196 |
| posthog | 2,954 | 2,947 | 7 | 1,222 | 0 | 2,947 |
| prisma | 133 | 132 | 1 | 9 | 0 | 132 |
| proxmox | 716 | 710 | 6 | 130 | 155 | 710 |
| questrade | 25 | 25 | 0 | 6 | 0 | 25 |
| reddit | 103 | 103 | 0 | 41 | 0 | 103 |
| redis-cloud | 174 | 174 | 0 | 57 | 0 | 174 |
| remote | 311 | 308 | 3 | 76 | 0 | 308 |
| render | 267 | 266 | 1 | 8 | 0 | 266 |
| resend | 141 | 140 | 1 | 14 | 0 | 140 |
| revenuecat | 161 | 161 | 0 | 89 | 0 | 161 |
| rivet | 19 | 19 | 0 | 9 | 0 | 19 |
| s2 | 28 | 28 | 0 | 11 | 0 | 28 |
| scaleway | 1,601 | 1,580 | 21 | 275 | 0 | 1,580 |
| sentry | 293 | 290 | 3 | 82 | 0 | 290 |
| shotstack | 23 | 23 | 0 | 13 | 0 | 23 |
| slack | 384 | 384 | 0 | 159 | 0 | 384 |
| snapchat | 248 | 246 | 2 | 163 | 0 | 246 |
| spacetimedb | 21 | 21 | 0 | 7 | 0 | 21 |
| sproutboat | 39 | 35 | 4 | 13 | 0 | 35 |
| squarespace | 53 | 52 | 1 | 7 | 0 | 52 |
| stackit | 1,054 | 1,054 | 0 | 149 | 0 | 1,054 |
| starburst-galaxy | 205 | 205 | 0 | 1 | 0 | 205 |
| steel | 72 | 61 | 11 | 16 | 0 | 61 |
| stripe | 651 | 650 | 1 | 292 | 0 | 650 |
| supabase | 171 | 170 | 1 | 32 | 0 | 170 |
| surrealdb | 16 | 16 | 0 | 6 | 0 | 16 |
| tailscale | 93 | 91 | 2 | 2 | 0 | 91 |
| technitium | 127 | 127 | 0 | 14 | 0 | 127 |
| telegram | 194 | 161 | 33 | 24 | 0 | 161 |
| temporal | 104 | 104 | 0 | 76 | 0 | 104 |
| tencentcloud | 15,497 | 15,497 | 0 | 0 | 0 | 15,497 |
| tiktok-business | 209 | 206 | 3 | 199 | 0 | 206 |
| tinybird | 66 | 58 | 8 | 57 | 0 | 58 |
| trigger-dev | 88 | 88 | 0 | 25 | 0 | 88 |
| turbopuffer | 16 | 16 | 0 | 15 | 0 | 16 |
| turso | 53 | 53 | 0 | 1 | 0 | 53 |
| twitch | 150 | 150 | 0 | 3 | 0 | 150 |
| typesense | 79 | 79 | 0 | 19 | 0 | 79 |
| unifi | 192 | 33 | 159 | 23 | 0 | 33 |
| unkey | 136 | 136 | 0 | 38 | 0 | 136 |
| vanta | 435 | 422 | 13 | 8 | 0 | 422 |
| vercel | 491 | 483 | 8 | 151 | 0 | 483 |
| verified | 193 | 192 | 1 | 61 | 0 | 192 |
| viber | 7 | 7 | 0 | 0 | 0 | 7 |
| wechat | 196 | 180 | 16 | 6 | 0 | 180 |
| whatsapp | 111 | 104 | 7 | 7 | 0 | 104 |
| whop | 540 | 540 | 0 | 196 | 0 | 540 |
| workos | 304 | 304 | 0 | 23 | 0 | 304 |
| x | 275 | 257 | 18 | 73 | 0 | 257 |
| xata | 80 | 80 | 0 | 7 | 0 | 80 |
| yandex-cloud | 2,192 | 2,158 | 34 | 1,254 | 0 | 2,158 |
| zendesk | 693 | 687 | 6 | 220 | 0 | 687 |
| zerossl | 11 | 11 | 0 | 0 | 0 | 11 |

## First reason for each skipped operation

| Reason | Operations |
| --- | ---: |
| AWS protocol other than JSON 1.0 or 1.1 | 13,388 |
| dynamic endpoint | 1,818 |
| AWS RPCv2 CBOR | 1,758 |
| gRPC | 322 |
| request media | 255 |
| non-scalar delimited parameter | 252 |
| non-JSON media | 227 |
| unsupported binding distilled.protocols#stringEncoded | 178 |
| binary data | 153 |
| mixed body bindings | 140 |
| nonstandard route | 109 |
| unbound read argument | 91 |
| LinkedIn REST.li | 82 |
| indistinguishable union payloads | 73 |
| binary response body | 54 |
| AWS operation auth override | 38 |
| custom credentials | 35 |
| AWS endpoint discovery | 32 |
| streaming | 25 |
| AWS Query-compatible JSON | 23 |
| binary response | 18 |
| unbounded recursive union | 16 |
| AWS endpoint prefix | 15 |
| ACME JWS | 12 |
| unmatched path label | 10 |
| AWS signing scheme | 8 |
| missing path label | 7 |
| complex URL or header parameter | 6 |
| duplicate JSON key | 2 |
| AWS event or byte stream | 1 |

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
