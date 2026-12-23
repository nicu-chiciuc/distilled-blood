# Distilled compatibility

Generated from the upstream TypeScript services and GraphQL clients. A runtime export match checks names and callable shapes. The Blood check covers the largest module in each service tree and every GraphQL package. Neither check measures live API parity.

SDK calls use an explicit Bun host running the matching Distilled code. GraphQL calls use Blood’s HTTP transport. The standalone Smithy generator has a separate coverage report.

## [v1.0.0-rc.24 · f0c442f793](https://github.com/alchemy-run/distilled/tree/f0c442f793370b1e3f27086ac04277e28acaa425)

- 157 root generators represented. Distilled ships some services in separate packages and some packages have multiple API trees.
- 158,331 Blood bindings from 158,331 declarations. All 3,649 service modules matched SDK runtime exports. 38 methods read a bounded prefix of an event stream.
- 81,101 bindings have at least one reported fallback. Common cases include deep object graphs, unions, binary values and objects too wide for Blood’s JSON derive.
- 37,602 SDK bindings and 1,539 of 1,539 GraphQL root fields passed Blood checks in 161 packages.

| GraphQL provider | Queries | Mutations | Generated |
| --- | ---: | ---: | ---: |
| expo-eas | 57 | 88 | 145 |
| fly-io | 32 | 62 | 94 |
| github | 30 | 285 | 315 |
| hashnode | 13 | 11 | 24 |
| linear | 166 | 351 | 517 |
| railway | 172 | 272 | 444 |

## [Development snapshot · ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed)

- 169 root generators represented. Distilled ships some services in separate packages and some packages have multiple API trees.
- 163,845 Blood bindings from 163,845 declarations. All 3,925 service modules matched SDK runtime exports. 42 methods read a bounded prefix of an event stream.
- 84,690 bindings have at least one reported fallback. Common cases include deep object graphs, unions, binary values and objects too wide for Blood’s JSON derive.
- 39,442 SDK bindings and 1,550 of 1,550 GraphQL root fields passed Blood checks in 175 packages.

| GraphQL provider | Queries | Mutations | Generated |
| --- | ---: | ---: | ---: |
| expo | 57 | 93 | 150 |
| fly-io | 32 | 62 | 94 |
| github | 30 | 285 | 315 |
| hashnode | 13 | 11 | 24 |
| linear | 166 | 351 | 517 |
| railway | 174 | 276 | 450 |
