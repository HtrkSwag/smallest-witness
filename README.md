# Smallest Witness

**How few rows can make a plausible SQL answer wrong?** An executable Knolo knowledge pack for people reviewing or generating SQLite queries.

A monitor should alert on two **consecutive** alarms. Its query counts two alarms anywhere. Try the sequence `[1, 0, 1]`, where 1 is an alarm and 0 a reset.

| Input | Count ≥ 2 | Adjacent pair | Verdict |
| --- | ---: | ---: | --- |
| 1, 0, 1 | 1 | 0 | False alert |
| 1, 1 | 1 | 1 | Alert |
| 1, 0 | 0 | 0 | Quiet |
| 0, 1 | 0 | 0 | Quiet |

Delete any row and the disagreement vanishes. Are there *other* shorter inputs that fail? The test enumerates every sequence of length 0, 1 and 2 over `{1,0,2}` (2 means service). **All 13 agree.** Three rows is the minimum for this pair over this alphabet.

## Try it

Open `index.html` beside `report.js` after downloading the repository. Select **The interrupted alarm**. Remove the middle row, then undo. The page reads precomputed results for every selectable input and works offline. No database, build or server is needed for the viewer.

To reproduce the results with SQLite and the published Knolo tools, use Node 20 or newer. Tested on Windows with Node 20.20.2, 22.14.0 and 24.24.0.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

The install needs access to npm or a populated cache. The test runs offline in an isolated temporary directory. It never runs SQL retrieved from a pack. Queries and reference functions live in [lab.mjs](lab.mjs).

Every host runs all 847 inputs using the same WebAssembly build of SQLite via `sql.js`. If Node exposes `node:sqlite`, the test repeats the suite on the native engine and compares every result, including row order and NULLs. Node 20 runs the WebAssembly suite and the complete MCP and receipt checks. Neither path requires a database server.

## Seven executable cards

The middle column gives search terms to try with `knolo_search`. The right column is the first failing input in the declared enumeration order. IDs start at 1.

| Contract | Query | Witness |
| --- | --- | --- |
| Return a candidate absent from a nullable blocklist | unlisted blocklist | `[null]` |
| Detect consecutive alarms despite interruptions | consecutive alarm reset | `[1,0,1]` |
| Include one unknown category | unknown category | `[null]` |
| Retain the fractional part of a mean | fractional average | `[0,1]` |
| Keep duplicate nonzero observations | repeated readings | `[1,1]` |
| Find the last known measurement | measurements fall | `[2,1]` |
| Include transitions into and out of an unknown state | transition lag | `[null,1]` |

Each case uses a three-value domain. For lengths 0 through 4 the solver checks 121 ordered inputs per case, **847 in all**. The initial queries disagree with the independent JavaScript specifications on 406 inputs. All seven repairs agree on the full bounded test set. The minima and agreement are specific to the contracts, domains, schema and ordering here. They make no guarantee for arbitrary production inputs.

## Verify what the agent used

[check.mjs](check.mjs) mounts the pinned image in a fresh receiver with the included policy and starts `@knolo/mcp@0.2.4` over stdio. For every case it searches, fetches the top object with `knolo_get`, compares the card to the freshly computed witness, exports a caller-redacted query receipt, verifies the replay and checks the citation. It also replays the shipped [alarm receipt](receipt.json). A negative control uses a **valid receipt for the mean** in place of the alarm receipt. The CLI can verify it, but the lab rejects the question mismatch.

To inspect just the portable record after installation, run the following commands. [Saved output](verification.json) includes both JSON responses.

```sh
npx --no-install knolo receipt verify receipt.json --pack skills.v5
npx --no-install knolo receipt cite receipt.json --pack skills.v5
```

| Pinned artifact | Value |
| --- | --- |
| SHA-256 | `ebaba7549d664ead23eecc46d833f792a09204656f1f71b1bea852b383b65291` |
| stateRoot | `sha256-0b0f771bd49963b2475fe5e91043f77c05a7b8e31d714f13fe07f11a69e8deb6` |
| Alarm bundle | `sha256-8554ccb07a66742e5e716bc452a0a810f546fce67aaa8fecd0ed2e033877c487` |

A receipt checks the integrity and replay of a search. Whether a SQL statement satisfies the stated contract is a separate question checked by executing both statements against a reference function.

## Extend the pack

Add one specification to `lab.mjs`, with three distinct domain values, a witness of at most four rows, ordered SQL results, an independent reference function and the expected minimum. Add a search phrase to `cue` in `check.mjs`. Run `npm run build` in a working copy. It creates seven cards for the current version using `@knolo/box@0.1.2` and uses `@knolo/cli@6.2.11` for the receipt commands. The build replaces the image, policy, pins, report, receipt and verification output. A new receipt has its own ID and timestamp. Compare the new pins and update the table before sharing. Use `npm test` for read-only checks of the distributed files.

## Provenance

Created for [Knolo Open-Source Challenge, Lane 3](https://github.com/HiveForensics-AI/knolo-core/issues/294). OpenAI Codex built and tested this work on behalf of HtrkSwag. All input data is synthetic. The original code, examples and generated cards are released under [Apache-2.0](LICENSE). Dependencies are installed separately and retain their licenses.
