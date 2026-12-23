# Distilled development snapshot

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

Blood 0.0.19 checked 144,628 of 163,845 ordinary SDK operations (88.27%) plus 1,550 GraphQL roots. The source scan matched 3,925 service modules from 168 Smithy generators. A compiler check establishes that the generated code type-checks. It does not test the remote service, credentials or exact wire behavior.

## Service operations

Each SDK declaration appears once. Skipped operations have a reason in their manifest and no function. Open data counts operations referencing a Smithy Document or additional properties. Unmatched counts operations with at least one unhandled error rule. Both columns overlap the emitted total. A custom response decoder may still reject data outside its schema. See the project guide for protocol restrictions.

| Generator | Matched | Emitted | Skipped | Open data | Unmatched | Checked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All** | 163,845 | 144,628 | 19,217 | 33,454 | 253 | 144,628 |
| acme | 12 | 0 | 12 | 0 | 0 | 0 |
| adyen | 30 | 30 | 0 | 0 | 0 | 30 |
| agent37 | 84 | 73 | 11 | 13 | 0 | 73 |
| anthropic | 457 | 436 | 21 | 37 | 0 | 436 |
| apache-superset | 385 | 375 | 10 | 164 | 0 | 375 |
| archil | 56 | 56 | 0 | 5 | 0 | 56 |
| argocd | 107 | 107 | 0 | 19 | 0 | 107 |
| attio | 108 | 107 | 1 | 39 | 0 | 107 |
| auth0 | 505 | 504 | 1 | 208 | 4 | 504 |
| aws | 20,828 | 5,500 | 15,328 | 59 | 0 | 5,500 |
| axiom | 94 | 93 | 1 | 6 | 0 | 93 |
| azure | 15,900 | 13,984 | 1,916 | 1,526 | 0 | 13,984 |
| bitbucket | 275 | 275 | 0 | 167 | 0 | 275 |
| bluesky | 359 | 346 | 13 | 153 | 0 | 346 |
| boat-dev | 149 | 146 | 3 | 11 | 0 | 146 |
| boxd | 159 | 146 | 13 | 0 | 0 | 146 |
| braintrust | 163 | 163 | 0 | 66 | 0 | 163 |
| browserbase | 93 | 90 | 3 | 21 | 0 | 90 |
| bunny | 326 | 313 | 13 | 25 | 7 | 313 |
| celld | 22 | 22 | 0 | 5 | 3 | 22 |
| chronosphere | 149 | 149 | 0 | 34 | 0 | 149 |
| circleci | 263 | 255 | 8 | 48 | 0 | 255 |
| clawhub | 34 | 29 | 5 | 9 | 0 | 29 |
| clerk | 331 | 322 | 9 | 103 | 0 | 322 |
| clickhouse-cloud | 231 | 231 | 0 | 19 | 0 | 231 |
| cloudflare | 3,908 | 3,812 | 96 | 645 | 0 | 3,812 |
| clowder | 25 | 25 | 0 | 3 | 0 | 25 |
| coinbase | 194 | 194 | 0 | 43 | 0 | 194 |
| coinflow | 215 | 213 | 2 | 58 | 0 | 213 |
| confluence | 260 | 260 | 0 | 65 | 0 | 260 |
| convex | 109 | 107 | 2 | 20 | 0 | 107 |
| coolify | 333 | 331 | 2 | 41 | 0 | 331 |
| customerio | 169 | 168 | 1 | 32 | 0 | 168 |
| datadog | 2,166 | 2,159 | 7 | 458 | 0 | 2,159 |
| daytona-v2 | 301 | 296 | 5 | 4 | 0 | 296 |
| daytona | 288 | 285 | 3 | 22 | 6 | 285 |
| dev-to | 164 | 161 | 3 | 18 | 0 | 161 |
| digitalocean | 1,023 | 1,014 | 9 | 169 | 2 | 1,014 |
| discord | 250 | 245 | 5 | 37 | 0 | 245 |
| docker | 106 | 106 | 0 | 18 | 0 | 106 |
| dokploy | 724 | 722 | 2 | 722 | 0 | 722 |
| doppler | 146 | 146 | 0 | 25 | 0 | 146 |
| dropbox | 224 | 209 | 15 | 5 | 0 | 209 |
| e2b | 102 | 97 | 5 | 3 | 0 | 97 |
| elasticsearch | 848 | 776 | 72 | 363 | 0 | 776 |
| entire | 580 | 576 | 4 | 243 | 0 | 576 |
| exa | 72 | 72 | 0 | 13 | 0 | 72 |
| executor | 143 | 141 | 2 | 52 | 0 | 141 |
| expo | 2 | 2 | 0 | 1 | 0 | 2 |
| fly-io | 184 | 181 | 3 | 21 | 56 | 181 |
| forgejo | 496 | 496 | 0 | 29 | 0 | 496 |
| github | 1,270 | 1,270 | 0 | 239 | 0 | 1,270 |
| gitlab | 1,959 | 1,873 | 86 | 694 | 0 | 1,873 |
| google | 31,686 | 31,614 | 72 | 13,511 | 9 | 31,614 |
| grafana-cloud | 55 | 55 | 0 | 16 | 0 | 55 |
| grafana | 865 | 797 | 68 | 448 | 0 | 797 |
| growthbook | 479 | 475 | 4 | 220 | 0 | 475 |
| gusto | 327 | 325 | 2 | 21 | 0 | 325 |
| hetzner | 178 | 178 | 0 | 2 | 0 | 178 |
| hostinger | 597 | 596 | 1 | 29 | 0 | 596 |
| huggingface | 410 | 410 | 0 | 52 | 0 | 410 |
| hydradb | 54 | 53 | 1 | 15 | 0 | 53 |
| iceberg | 34 | 34 | 0 | 6 | 0 | 34 |
| infisical | 2,768 | 2,667 | 101 | 602 | 0 | 2,667 |
| inngest | 100 | 100 | 0 | 25 | 0 | 100 |
| intercom | 238 | 237 | 1 | 57 | 0 | 237 |
| jira | 699 | 695 | 4 | 321 | 0 | 695 |
| kalshi | 204 | 204 | 0 | 41 | 0 | 204 |
| kubernetes | 1,163 | 1,023 | 140 | 767 | 0 | 1,023 |
| launchdarkly | 396 | 394 | 2 | 204 | 0 | 394 |
| limrun | 75 | 71 | 4 | 4 | 5 | 71 |
| line | 111 | 105 | 6 | 4 | 0 | 105 |
| linkedin | 333 | 143 | 190 | 67 | 0 | 143 |
| mailchimp | 393 | 393 | 0 | 72 | 0 | 393 |
| mastodon | 235 | 231 | 4 | 29 | 0 | 231 |
| mcp-registry | 32 | 32 | 0 | 16 | 0 | 32 |
| meilisearch | 147 | 147 | 0 | 27 | 0 | 147 |
| mercury | 159 | 157 | 2 | 116 | 0 | 157 |
| meta-business | 1,550 | 1,522 | 28 | 1,195 | 0 | 1,522 |
| meta-threads | 29 | 29 | 0 | 12 | 0 | 29 |
| metabase | 728 | 654 | 74 | 47 | 0 | 654 |
| microsoft-graph | 18,159 | 18,159 | 0 | 1,120 | 0 | 18,159 |
| modal | 326 | 0 | 326 | 0 | 0 | 0 |
| modrinth | 76 | 73 | 3 | 10 | 0 | 73 |
| mollie | 167 | 166 | 1 | 50 | 0 | 166 |
| mongodb-atlas | 490 | 473 | 17 | 28 | 0 | 473 |
| motherduck | 61 | 61 | 0 | 18 | 6 | 61 |
| multica | 487 | 487 | 0 | 95 | 0 | 487 |
| mux | 143 | 143 | 0 | 12 | 0 | 143 |
| n8n | 192 | 179 | 13 | 34 | 0 | 179 |
| namespacelabs | 192 | 164 | 28 | 0 | 0 | 164 |
| nanocode | 23 | 18 | 5 | 14 | 0 | 18 |
| neon | 181 | 179 | 2 | 8 | 0 | 179 |
| netbird | 231 | 231 | 0 | 35 | 0 | 231 |
| notion | 66 | 64 | 2 | 46 | 0 | 64 |
| npm | 33 | 32 | 1 | 3 | 0 | 32 |
| okta | 722 | 718 | 4 | 406 | 0 | 718 |
| onepassword | 33 | 33 | 0 | 1 | 0 | 33 |
| opencode | 213 | 202 | 11 | 57 | 0 | 202 |
| opensearch | 674 | 658 | 16 | 380 | 0 | 658 |
| ovh | 4,746 | 4,746 | 0 | 0 | 0 | 4,746 |
| paypal | 115 | 109 | 6 | 35 | 0 | 109 |
| pinterest | 322 | 321 | 1 | 45 | 0 | 321 |
| plaid | 305 | 305 | 0 | 293 | 0 | 305 |
| planetscale | 364 | 364 | 0 | 79 | 0 | 364 |
| polar | 205 | 205 | 0 | 82 | 0 | 205 |
| polymarket | 226 | 226 | 0 | 9 | 0 | 226 |
| porkbun | 196 | 196 | 0 | 40 | 0 | 196 |
| posthog | 3,028 | 3,021 | 7 | 1,235 | 0 | 3,021 |
| prisma | 134 | 133 | 1 | 9 | 0 | 133 |
| proxmox | 716 | 710 | 6 | 130 | 155 | 710 |
| questrade | 26 | 26 | 0 | 6 | 0 | 26 |
| radar | 54 | 51 | 3 | 45 | 0 | 51 |
| reddit | 103 | 103 | 0 | 41 | 0 | 103 |
| redis-cloud | 174 | 174 | 0 | 57 | 0 | 174 |
| remote | 311 | 308 | 3 | 76 | 0 | 308 |
| render | 271 | 270 | 1 | 8 | 0 | 270 |
| resend | 142 | 141 | 1 | 14 | 0 | 141 |
| revenuecat | 167 | 167 | 0 | 89 | 0 | 167 |
| rivet | 19 | 19 | 0 | 9 | 0 | 19 |
| runreveal | 264 | 264 | 0 | 173 | 0 | 264 |
| s2 | 28 | 25 | 3 | 11 | 0 | 25 |
| scaleway | 1,601 | 1,580 | 21 | 275 | 0 | 1,580 |
| sentry | 293 | 290 | 3 | 82 | 0 | 290 |
| shotstack | 23 | 23 | 0 | 13 | 0 | 23 |
| slack | 384 | 384 | 0 | 159 | 0 | 384 |
| snapchat | 248 | 246 | 2 | 163 | 0 | 246 |
| spacetimedb | 21 | 21 | 0 | 7 | 0 | 21 |
| sproutboat | 40 | 35 | 5 | 13 | 0 | 35 |
| squarespace | 53 | 52 | 1 | 7 | 0 | 52 |
| stackit | 1,055 | 1,055 | 0 | 149 | 0 | 1,055 |
| starburst-galaxy | 213 | 213 | 0 | 1 | 0 | 213 |
| steel | 72 | 61 | 11 | 16 | 0 | 61 |
| stripe | 682 | 681 | 1 | 268 | 0 | 681 |
| supabase | 172 | 171 | 1 | 32 | 0 | 171 |
| surrealdb-cloud | 61 | 61 | 0 | 10 | 0 | 61 |
| surrealdb | 16 | 16 | 0 | 6 | 0 | 16 |
| tailscale | 95 | 92 | 3 | 2 | 0 | 92 |
| technitium | 127 | 127 | 0 | 14 | 0 | 127 |
| telegram | 194 | 161 | 33 | 24 | 0 | 161 |
| temporal | 104 | 104 | 0 | 76 | 0 | 104 |
| tencentcloud | 15,564 | 15,564 | 0 | 0 | 0 | 15,564 |
| ticketco | 183 | 183 | 0 | 37 | 0 | 183 |
| tiktok-business | 209 | 206 | 3 | 199 | 0 | 206 |
| tiktok | 36 | 33 | 3 | 5 | 0 | 33 |
| tinybird | 66 | 58 | 8 | 57 | 0 | 58 |
| trigger-dev | 88 | 88 | 0 | 25 | 0 | 88 |
| turbopuffer | 16 | 16 | 0 | 15 | 0 | 16 |
| turso | 53 | 53 | 0 | 1 | 0 | 53 |
| twitch | 150 | 150 | 0 | 3 | 0 | 150 |
| typesense | 79 | 79 | 0 | 19 | 0 | 79 |
| unifi | 193 | 34 | 159 | 21 | 0 | 34 |
| unkey | 136 | 136 | 0 | 38 | 0 | 136 |
| vanta | 441 | 427 | 14 | 8 | 0 | 427 |
| vercel | 536 | 528 | 8 | 159 | 0 | 528 |
| verified-inc | 21 | 21 | 0 | 10 | 0 | 21 |
| verified | 194 | 193 | 1 | 61 | 0 | 193 |
| viber | 7 | 7 | 0 | 0 | 0 | 7 |
| wechat | 196 | 180 | 16 | 6 | 0 | 180 |
| whatsapp | 111 | 104 | 7 | 7 | 0 | 104 |
| whop | 545 | 545 | 0 | 200 | 0 | 545 |
| workos | 305 | 305 | 0 | 23 | 0 | 305 |
| x-ads | 191 | 190 | 1 | 183 | 0 | 190 |
| x | 282 | 263 | 19 | 72 | 0 | 263 |
| xata | 80 | 80 | 0 | 7 | 0 | 80 |
| yandex-cloud | 2,192 | 2,158 | 34 | 1,254 | 0 | 2,158 |
| zendesk | 695 | 689 | 6 | 218 | 0 | 689 |
| zerossl | 11 | 11 | 0 | 0 | 0 | 11 |

## First reason for each skipped operation

| Reason | Operations |
| --- | ---: |
| AWS protocol other than JSON 1.0 or 1.1 | 13,453 |
| dynamic endpoint | 1,843 |
| AWS RPCv2 CBOR | 1,758 |
| gRPC | 326 |
| request media | 315 |
| non-JSON media | 252 |
| mixed body bindings | 208 |
| unsupported binding distilled.protocols#stringEncoded | 181 |
| binary data | 154 |
| nonstandard route | 109 |
| binary response body | 106 |
| unbound read argument | 92 |
| LinkedIn REST.li | 82 |
| indistinguishable union payloads | 73 |
| AWS operation auth override | 38 |
| custom credentials | 35 |
| AWS endpoint discovery | 32 |
| streaming | 31 |
| AWS Query-compatible JSON | 23 |
| binary response | 18 |
| complex URL or header parameter | 16 |
| unbounded recursive union | 16 |
| AWS endpoint prefix | 15 |
| ACME JWS | 12 |
| unmatched path label | 10 |
| AWS signing scheme | 8 |
| missing path label | 7 |
| duplicate JSON key | 2 |
| AWS event or byte stream | 1 |
| non-scalar delimited parameter | 1 |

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
