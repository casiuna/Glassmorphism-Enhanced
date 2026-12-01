# Releasing Glassmorphism Enhanced

Repository: https://github.com/casiuna/Glassmorphism-Enhanced

See [Latest Release](https://github.com/casiuna/Glassmorphism-Enhanced/releases/latest) for live publication status. The historical v1.2.1 release remains pinned to `0332d5f7c73f7994ba21c01e4b739d04835120b1`. The theme identity remains `Enhanced`. Pre-release acceptance does not update a historical Tag, production or the theme market.

**Publication authority and display:** future versions require separate owner approval and all release gates. The GitHub Release title is always the manifest-derived tag `vX.Y.Z`, without a repeated body heading. CI reads exactly `docs/release-notes-vX.Y.Z.md`, rejects missing/empty/version-mismatched notes and never falls back to a previous version. CI is the authoritative new-release build; never upload a dirty validation ZIP or relax the verifier. Documentation-only commits cannot authorize a new version, asset replacement, Tag movement, market update or production deployment.

**Exactly one public ZIP:** `Glassmorphism-Enhanced-vX.Y.Z.zip` is the native theme. Distribute the native plugin ZIPs and Helper inside the Components `.tar.gz`; the optional Full `.tar.gz` retains its installer and existing scope. Do not attach the inner ZIPs separately: the market updater relies on a single public ZIP. Theme `dist/BUILD.json`, Return Route module BUILD files and Full manifest bind the same clean commit. For local acceptance use a frozen dependency install, run the production build, `python3 scripts/package-full.py`, `python3 scripts/package-traffic-cycle.py`, and the delivery verifier after the tests. Compare SHA-256 across two independent clean builds with the same toolchain; publish only after separate approval.

**Existing market entry:** do not open another new-theme issue. Any later market update requires separate authorization, an officially downloaded and verified asset, and the updater/normal PR flow for short `Enhanced`; never force-write the official market main. No market update is authorized in this acceptance stage.

**Historical scope:** the monthly-window compatibility discussion and v1.0.2/v1.0.3 incident notes below describe v1.0.6 and earlier releases, not the current implementation. That frontend monthly implementation was withdrawn in v1.0.7; current machine-cumulative traffic semantics are in the [README](../README.md#流量说明). Existing release policies and historical records remain intact.

**Historical v1.0.6** was published on **2026-10-18** at `b9f7f4f730a9e8445d261363fe8c070c98bd3001`. Its annotated tag, [GitHub Release](https://github.com/casiuna/Glassmorphism-Enhanced/releases/tag/v1.0.6) and `komari-theme-Glassmorphism-build-b9f7f4f.zip` remain unchanged. Historical v1.0.5 and earlier tags/assets are also retained. See [v1.0.6 notes](release-notes-v1.0.6.md).

All repository changes must target **`casiuna/Glassmorphism-Enhanced`** only. Upstream is read-only: no upstream PRs, pushes, issues, comments or reviews. GitHub publication is separate from installing a theme on a production Komari server; production, databases and provider accounts are not modified by documentation synchronization.

## Independent version policy

The independent version line began at **1.0.0**. `komari-theme.json.version` is the Theme and Full version source; do not add `package.json.version`. Optional components use their own manifests and version numbers. Build provenance goes in metadata and checksums rather than version suffixes.

Write the version's Markdown with the local version bump: describe user-visible changes, upgrades, tests and limitations without private identifiers or production evidence. Intermediate iterations go in the development log; only approved formal releases get a version-specific Release body and Tag. The maintainer reviews and pushes the public source; development does not require GitHub credentials.

- Bugfix: `1.0.1`, `1.0.2`, `1.0.3`, …
- Compatible feature: `1.1.0`, `1.2.0`, …
- Breaking change: `2.0.0`.
- No `-enhanced.x` suffix and no upstream version in our release number.
- Upstream base: Glassmorphism v3.3.7. Record future upstream provenance in CHANGELOG / AICACHE, independently of our SemVer.
- Keep the historical `v3.3.7-enhanced.1` tag/Release. Numeric comparison against the old line must not be used to select the independent release.

## Tag namespace sanitation

The fork's inherited upstream SemVer tags were audited before the independent release line was reopened. The 43 inherited original tags are preserved as `upstream-<original-tag>` refs and removed from the fork's original namespace. Existing release tags, including `v1.0.0` through published `v1.0.6`, `v3.3.7-enhanced.1`, `upstream-v1.0.0`, and `komari`, remain protected. Any future owner-approved release namespace must be checked for collisions before publication; published tags must not be reused or moved.

## v1.0.5 Transit configuration migration

Old format: `TargetNode|RelayNode|Task`. New format: `RelayNode|TargetNode|Task`, for example `RelayNode|TargetNode|Relay-Target`. Existing configurations must **manually swap the first two columns** before using v1.0.5; do not claim automatic migration. No old-order autodetection or backend writes are performed. The last valid row per target still wins, and multiple targets may share one relay. See [Transit rules](transit-rules.md) and the [v1.0.5 release notes](release-notes-v1.0.5.md).

## Historical v1.0.6: Komari 1.5.0 compatibility and monthly traffic

The following records the retired v1.0.6 monthly implementation, not v1.1.0 behavior.

The source-audited compatibility targets for this bugfix are **Komari Server 1.5.0/1.5.1**; deterministic frontend tests are not production validation. The theme does not depend on `traffic_up` / `traffic_down` in `common:getNodesLatestStatus`; those latest payloads may contain only persistent `net_total_up` / `net_total_down` counters. Monthly quota usage is derived through the existing shared `public:queryMetrics` path using `traffic.up` and `traffic.down` with `aggregation=sum`; only uniquely matched observations inside the provisional current window are accumulated, and numeric quota usage additionally requires conservative returned-bucket coverage checks.

The provisional monthly window uses the existing `expired_at` UTC calendar day as the renewal-day anchor. Annual billing changes the fee cycle only; traffic still rolls monthly in this theme. Short months clamp day 29/30/31 to the last day, and the original day is restored in the next month that contains it. The cycle starts at UTC midnight so Komari's UTC-aligned rollup buckets do not include the previous calendar day. Provider reset dates/timezones and traffic rules are not inferred or verified from that metadata; official reconciliation remains separate.

In released v1.0.6, missing/incomplete monthly metric data is unknown/partial, never a machine cumulative value or manufactured zero. Complete returned-bucket evidence uses SUM + exact entity/range + UTC interval alignment + positive observation counts; it does not certify a provider bill or invisible reporting gaps. Shared/home never fans out history. A single-node detail may request bounded network history with start/end + safe hours + maxCount=-1, but reconstructed records lack coverage counts and can default absent fields to zero, so their subtotal stays partial. See [the read-only source audit and no-write reconciliation plan](monthly-traffic-reliability.md).

## Historical v1.0.2 incident and v1.0.3 hotfix

The v1.0.2 production regression was frontend request pressure: the shared monthly clock refreshed every minute while the traffic cache expired after 30 seconds, and missing metric data could start one full-cycle history request per node from the shared path. This could monopolize the shared request pool and delay monthly traffic, Ping/three-network data, and theme upload completion. There is no evidence of database corruption or writes/resetting of `net_total_*`; v1.0.3 addresses availability by using metric-to-legacy on shared paths, preserving legacy values while loading, and restricting history fallback to one explicitly opened detail node.

The historical v1.0.3 fixed rollout protection is explicitly withdrawn by the owner for this repair: all valid current cycles query immediately. Production and visual builds no longer inject a migration anchor. Existing stateless finance price/rate calculations remain unchanged; the financial metered estimator keeps its separate user-selected machine-counter scope.

## Review gate

**v1.1.0 local acceptance:** browser **81/81**, unit/component **67/67**, real Komari 1.6.0/1.5.1 integration **16/16**, plus TypeScript, full no-fix ESLint, diff-check and production build passed. Physical GPU telemetry was not tested. The historical browser report has no pinned source fingerprint; local package payloads were matched byte-for-byte to the recorded integration-tested bundle. See [the compatibility review](komari-1.6.0-compatibility.md) and [identity migration/backout](migration-v1.1.0.md).

Precisely review and commit the implementation, tests, manifest and documentation on the development branch. Before any separately authorized main update, independently verify fast-forward ancestry and tag collision state. The final v1.1.0 ZIP must be built from the reviewed release commit in CI; never publish a precommit validation ZIP or replace old tags/assets. Market submission is a separate authorized action after the official downloadable ZIP is verified.

v1.0.6 has passed its release gate and is published at `b9f7f4f730a9e8445d261363fe8c070c98bd3001`, with manifest 1.0.6. Documentation/workflow-only follow-up commits do not bump the manifest, rebuild its package, move its tag or rewrite its Release/assets. A future version requires its own approved version change, validation and collision checks; never reuse a published tag.

The `Release On Version Bump` workflow runs on this fork's `main` pushes only, without `workflow_dispatch`. `scripts/release-metadata.mjs detect` reads the actual manifest and compares it against the push's previous SHA. **Only `version_changed == 'true'` enables the existing tag-state check, production build, stable package verification, Tag creation and asset publication.** An existing Tag pointing at another commit still refuses publication. Bun 1.3.14, the frozen lockfile and all existing clean-source/module/installer checks remain required.

When the version is unchanged but that exact version's notes changed in the commit, a separate metadata-only step PATCHes the existing Release's `name` and `body`. It does not call create/delete/upload/tag mutation endpoints, has no create fallback, and reads back the same release ID, Tag object, target commit and asset identities/digests. The actual publication steps remain skipped. An unrelated unchanged-version commit leaves the existing release text alone.

`node --test tests/release/release-metadata.test.mjs` tests future-version selection, missing/mismatched notes, unchanged-version behavior, title/body rendering and PATCH/readback immutability before CI performs either path. Prepared text lives under ignored `test-results/release/`, so it cannot dirty a clean-source build. Do not copy a prior release's body into a future release.

## Verification

For a future version/source change, run the release checks below. Documentation-only synchronization instead checks links, YAML, unchanged-version gates and diff scope without rebuilding the published package.

```sh
bun install --frozen-lockfile
bun x --no-install eslint . --max-warnings 0
bun run type-check
node node_modules/@playwright/test/cli.js test -c tests/request-manager.config.ts
bun run test:visual
bun run build
git diff --check
```

For a native ZIP, inspect the actual downloaded asset, not just local `dist/`: top level must be exactly `komari-theme.json`, `preview.png`, `dist/`, with `short: Enhanced`, correct name/version and preserved notices. v1.2.1's existing `komari-theme-Glassmorphism-build-0332d5f.zip` URL and bytes are immutable. A future `Glassmorphism-Enhanced-vX.Y.Z.zip` migration is assessed in [release-assets.md](release-assets.md), not activated by this correction. Preserve old download URLs; do not rename/rebuild a published asset to repair documentation.

After an authorized push, read the exact main ref back. A new version requires successful Actions, matching Tag/Commit and downloaded asset verification. For unchanged-version maintenance, require publication steps to be skipped and existing Tag/asset IDs, names, hashes and URLs to remain unchanged. If notes changed, only the existing Release title/body may change, with its ID and original target commit preserved. Historical Tag contents and bundled documents never follow main-branch documentation edits; maintained Release links must make that distinction clear.

## Identity separation

Git clone/fetch/normal fast-forward push may use the existing SSH identity. Public metadata, Actions status and assets can be verified read-only. The metadata-only workflow uses its repository-scoped `GITHUB_TOKEN` with the existing Contents Write permission, restricted in code to the explicit Release text PATCH/readback flow; no additional credential is placed in the repository. A separately provided fine-grained PAT is an alternative, not a requirement or a license to change tags/assets. Never place tokens/private keys in source, docs, logs or reports.
