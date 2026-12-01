# Enhanced fixed-target helper · optional companion (0.4.0)

This optional, separately installed Linux helper is not required for the native Enhanced theme, manual route labels, Ping, Transit or traffic cycles. Install it only on explicitly authorized source nodes participating in the experimental collection chain, not on every VPS. It is not a Komari Agent replacement. The helper itself requires Python >=3.10 and an administrator-provided Linux `traceroute`; it does not install dependencies. UDP remains available. TCP uses fixed port 443. Both use compiled-in IPv4 targets; IPv6 probes are rejected. No command, hostname, executable, port or target is accepted from the panel.

**Theme / Full 1.3.0 pairs with Return Route Plugin / Helper 0.3.1. Automatic collection and external ASN queries default off; release does not imply production-network collection or reliable commercial-route classification has been validated.** Fixtures are explicitly marked `fixture`/模拟. Real-network production TCP/UDP behavior, Team Cymru availability, systemd/OpenRC runtime and IPv6 are not certified by offline tests. Historical release-tag and bundled documents are immutable.

## Installation and local choices

1. Prefer the existing Full product's node-local bootstrap. Alternatively extract this helper archive into a private staging directory and run `python3 install.py --prefix /opt/enhanced-route-helper/0.3.1`. This copies enumerated files only; existing prefixes are refused. It does not create users, install services, change networking or read credentials.
2. Keep installed code non-writable by the dedicated unprivileged service account. Point `/opt/enhanced-route-helper/current` at the chosen version.
3. Keep the helper configuration directory `0700`, with `helper.json` and the selected node token file both `0600`, owned by that service account. Use the exact UUID, HTTPS panel origin and absolute token-file path. URL credentials, path, query and fragment are rejected. `allowLoopback` remains false outside an isolated local lab.
4. Never put credentials in argv, environment variables, browser, systemd unit, URL or shell history. The helper only sends the node token inside HTTPS JSON POST bodies to the configured panel, using Komari 1.6.0 native Agent authentication. It does not change the Agent.
5. Upgrade the plugin to the matching 0.3.1 component **before** upgrading the helper. Approve only the existing `node` and `allowRoutes` permissions. Authorize the exact UUID; the panel selects only beijing/shanghai/guangzhou and a period of 60–10080 minutes.
6. In this node's private configuration, set `probeProtocols` to `["udp"]`, `["tcp"]` or `["udp", "tcp"]`. Set `addressFamily: 4`. The example remains `enabled: false`; changing a protocol is not authorization to probe. Enable the local helper and panel UUID policy deliberately, then run once on an authorized **test node** and inspect the result.

A configuration without `probeProtocols` keeps schema1 UDP output; cached old results remain readable. New installations using `helper.example.json` select schema2 UDP explicitly. A same-identity Full bootstrap preserves the local protocol, prefix and external-query consent fields. Unknown fields, changed identities and credentials still cause a refusal.

### External ASN lookup consent

`cymruEnabled: false`, `cymruConsent: false` and `prefixHints: false` are defaults. To enable Team Cymru, an administrator must explicitly set **both** `cymruEnabled: true` and `cymruConsent: true` locally, with `probeProtocols` present. The helper announces this on stderr: **public responding hop IPs may be sent to `whois.cymru.com:43`**, with DNS resolution; node credentials, UUID and full reports are not sent there. This is a privacy decision, not an installation default or remotely supplied command.

Each WHOIS subprocess includes DNS in its maximum 2-second wall-clock timeout, has a 4096-byte response limit, and uses a fixed service and request format. The batch permits at most 8 uncached queries. Owner-only cache: at most 512 IPs, positive TTL 3600 seconds and failure TTL 300 seconds. Timeouts, malformed/mismatched responses, unavailable WHOIS, expired budgets and missing ASN data fall back to unknown or explicit low-confidence prefix hints. Prefixes never populate `asns` or override actual ASNs.

**The traceroute command no longer uses `-A`.** That option can make unbounded implicit registry queries outside the explicit consent/budget mechanism. Without enrichment, live traces may have no actual ASNs; this is shown honestly as unknown, not a fabricated commercial label. Previously stored ASN evidence is not erased. Annotated offline fixtures still exercise parsing with provenance `traceroute` and overall source `fixture`.

## systemd / OpenRC and TCP permission

Inspect and explicitly install at most one service template on the authorized test node. The systemd template retains its unprivileged user, empty capability set, `NoNewPrivileges`, read-only system and resource limits. It adds `StateDirectory=enhanced-route-helper` with mode `0700`; runtime lock/cache/cooldown files use that provided `STATE_DIRECTORY`, not read-only `/etc`. Outside systemd, those files live in the private, writable token-file directory. They are `0600`, reject symlinks/corruption and reserve the cooldown before executing a probe.

TCP `traceroute -T` often needs host-provided raw-socket permission. Neither installer nor helper grants capabilities, switches to root, changes sysctls or silently substitutes UDP. The shipped zero-capability service may therefore report `permission-denied` for TCP on such hosts; choose UDP or separately review host policy. This is not proof that TCP works on every VPS. No service was installed or started on the development host.

Only outbound HTTPS to the panel, fixed IPv4 traceroute traffic, and (only with consent) DNS/WHOIS to Team Cymru are used. No listening socket, speed test, ranking, report upload, dynamic target retrieval or dependency auto-installer is added.

## Limits, independent evidence and compatibility

Collection is serial, protected by an owner-only lock and persistent 60-second local cooldown, including after helper restart. Each trace: 20 TTLs, one packet per TTL, 1-second hop wait, at most 25 seconds wall-clock, 64 KiB combined stdout/stderr. Safe argv and a new process group are used; timeout/output overflow kills that group. Schema2 has an overall deadline no greater than 164 seconds or the remaining lease minus 16 seconds, and an 11000-byte encoded-result cap. Overflow becomes an explicit `output-limit` result, not silent successful truncation.

The panel still enforces native UUID identity, leases, request-body limits, per-node token buckets, enqueue cooldown, global concurrency and period caching. No arbitrary target, Shell field, remote protocol override or port is added to its jobs. All results remain administrator-only. Manual UUID overrides win, each protocol retains its own collection time and TTL, and old schema1 results remain readable.

The theme uses one neutral, compact return-route line with tiny carrier-color markers. No current valid result means no card region; unknown, expired, failed, fixture or disagreeing protocol results stay in administrator diagnostics rather than appearing as a confirmed line. Guests see only explicit manual labels, never private auto results or raw evidence. Administrators retain separate hops, IPv4, ASN/provenance, hidden TTLs, target reachability, lookup statistics and fixture/source timestamps in Enhanced management or authorized expanded details. ASN appearance never certifies a commercial product; CN2 GT/GIA remain candidates. IP prefix evidence is explicitly labelled as low-confidence and not ASN. The companion guide covers authorization and rollback; dirty development Full bundles cannot be used on non-loopback panels.

## Stop, uninstall and rollback

Disable the UUID/plugin policy, then stop/disable the selected service before changing code. Run the extracted archive's `install.py --prefix /opt/enhanced-route-helper/0.3.1 --uninstall`. Only unchanged, installer-owned files are removed. Unknown operator files, private credentials/config and runtime/cache remain until an explicit separate removal decision. No Agent, node tags, Ping tasks, counters, history, database or firewall is changed.

To roll back, retain the old code, matching plugin ZIP and private-state backup. Stop polling, restore/repoint code and plugin/state together, and remove new local options before using an older helper that rejects them. A plugin older than 0.3.0 cannot read schema2; disable polling and restore its pre-upgrade state rather than editing a live database. Turning off companion consumption restores manual-only presentation without deleting settings.

## Offline fixture smoke

`--fixture-dir PATH` requires a literal loopback panel and explicit `allowLoopback: true`. It reads fixed city/carrier/protocol files (UDP can fall back to old city/carrier filenames), executes neither traceroute nor WHOIS, and marks all results `fixture`. Fixtures are repository test data, not measured routes bundled as production results.

MIT attribution: Transit `ee9f31c5ff104e033ded858171ce0b63c672e878`, Copyright (c) 2026 yyy622hhh and Copyright (c) 2025 Tony Liu. Full permission notice is in LICENSE. Enhanced's root license and existing attributions remain unchanged. TcpQuality GPL-3.0-only is a method reference only; none of its Shell program is included here. See the product's `docs/tcpquality-adaptation.md` for scope and verification boundaries.

### TQ TCP (0.3.3, opt-in)

Use `city: "tq-tcp"` for the authorized node in the native plugin settings; omit `periodMinutes` for the 14-day default (20160). Keep the node configuration private, select `probeProtocols: ["tcp"]` and `tqTcp: true`, and remove its old `cdnTargets`. For ASN enrichment, explicitly opt in with both `cymruEnabled` and `cymruConsent`; the only third-party data sent is up to 96 public hop IPv4 addresses in one bounded Team Cymru query. The fixed TCP targets come from the TQ public catalog, not a live runtime feed. No UDP task or CDN override is allowed in this profile.

The existing administrator enqueue endpoint starts a manual job; `--once` consumes it without installing a service. For periodic use invoke the Helper from an existing scheduler; the Plugin dispatches only when due. The same-origin admin-only `POST /api/enhanced-route-probe/v1/tq-evidence` (`X-Enhanced-Route: 1`, JSON `{ "uuid": "…" }`) returns the latest attempt, per-target votes and per-carrier `lastValid` including its original timestamp. Helper 0.3.3 uses five fixed targets per carrier, requiring 3 of 5 agreeing votes; Plugin 0.3.5 still accepts 0.3.2 reports at 2 of 3. An unsuccessful attempt keeps the previous valid label and its time. Upgrade the Plugin before switching Helpers. Preserve the pre-upgrade Plugin archive and state checkpoint for rollback compatibility.

### TQ TCP 0.4.0 + IP profile (Helper 0.4.0 / Plugin 0.4.0)

Helper 0.4.0 traces **ten** fixed TCP/80 targets per carrier (北京 上海 江苏 浙江 广东 山东 湖北 四川 陕西 辽宁, TcpQuality public catalogue snapshot of 2026-11-26), six at a time within the existing 3-minute lease, and sends only hops that can decide a label (backbone ASNs, 59.43/202.97/219.158/218.105/210.51/223.120 prefixes, and the target). Up to 320 public hop IPv4 addresses may go to Team Cymru in one bounded query when `cymruEnabled` + `cymruConsent` are set.

Plugin 0.4.0 labels each carrier with the **best route observed on any path** — partial paths that stop before the target count — instead of a majority: 电信 CN2GIA > CN2GT > CTGNET > 163 (CN2 together with the 202.97 ChinaNet backbone is GT), 联通 9929 > 10099 > 4837 (10099 handing over to 4837 is reported as 4837), 移动 CMIN2 > CMI. A failed round keeps the last valid label. Plugin 0.4.0 still accepts 0.3.x (schema 4) reports and re-labels them with the same rules.

Optional IP profile in the same job — add to the **private** Helper config (requires `tqTcp: true`):

```json
{
  "tqTcp": true,
  "ipProfile": { "endpoint": "https://ip.net.coffee/api/ip/lookup/{ip}" }
}
```

The endpoint must be https with exactly one `{ip}`; it may be a self-hosted mirror with the same JSON fields and is never committed or published. The Helper looks up its own egress IPv4 (from the routing table; set `"publicIPv4"` for NAT hosts). Only `trust_score`, country / registered-country codes, `is_public_service`, residential / datacenter / VPN / proxy / Tor flags, ASN and ISP are kept — never the IP. Origin rules were refined in Plugin 0.4.5 (see below); a registered ≠ used mismatch is reported as `registered-elsewhere`, which theme 1.3.21+ shows as 广播. A failed lookup keeps the last valid profile.

`GET /api/enhanced-route-probe/v1/public` (no login) is designed to return route names and IP score/type only for nodes that are **both** enabled in the plugin **and** visible to anonymous Komari visitors, intersected on the server. **Plugin 0.4.1 keeps it closed (always `{"schema":1,"nodes":{}}`):** Komari 1.6.0 exposes the visitor node list to plugins only through `server.call`, which runs with administrator authority and no method allow-list, so this plugin does not request `allowSystemRPC`. Without a trustworthy non-admin list, hidden, newly hidden, deleted and private-site nodes could otherwise leak. Visitors keep manual labels / tags; administrators keep the full snapshot. Raw evidence stays administrator-only.

Plugin 0.4.3 adds the last valid IP profile (score, origin, flags, ASN, ISP — no IP) and the latest lookup status (`ok`, `not-configured`, `helper-upgrade-required`, `http-error`, `timeout`, `transport-failed`, `invalid-response`, `no-public-ipv4`) to the **administrator** snapshot. Visitors see IP score/type only after an administrator writes it into the node's own Komari tags from the Enhanced panel (`admin:editClient`, in the administrator's browser session; the plugin still has no system RPC), so Komari's native node visibility applies.

**Plugin 0.4.4 / Helper 0.4.1.** IP lookup is a per-node checkbox in the Enhanced panel (policy `ipProfile: true`, TQ only). The plugin tells Helper 0.4.1+ per job; the Helper then queries `https://ip.net.coffee/api/ip/lookup/{ip}` by default. The private `ipProfile` block is now optional and only overrides `endpoint` (compatible mirror) or `publicIPv4` (NAT). Older Helpers never receive the flag.

Experimental visitor-summary support requires a read-only HTTP response hook and a trustworthy anonymous principal provided by Komari. Native Komari 1.6.0 does not expose that principal to HTTP hooks, so the stable plugin does not request `allowHooks` and `/public` remains empty. Authorized administrator snapshots are independent of the visitor summary.

**Plugin 0.4.5 / Helper 0.4.2 — IP type evidence.** Net.Coffee omits `is_public_service` for ordinary IPs, so only an explicit `true` now counts as a public service (0.4.0–0.4.4 wrongly refused a verdict when it was absent). The Helper also sends the distinct per-source geolocation countries (`geo_sources`, max 8). Origin: every geolocation source agrees with the registered country → `native` (原生); they agree on another country → `registered-elsewhere` (注册地不同); missing or conflicting data or a public service → `unknown` (无法判断). The plugin itself never outputs 广播; theme 1.3.21+ displays `registered-elsewhere` as 广播 (registered ≠ used). Score stays `trust_score`. IPFinal is not used: no public API, and its terms forbid automated bulk querying.

**Plugin 0.4.6 — anonymous summary safeguards.** On a host that supplies a trustworthy principal to the HTTP hooks, administrator writes invalidate the observed visitor list, and its lifetime is limited to 30 seconds. Changes that bypass HTTP hooks are not detected before the cache expires. If the necessary hooks or a trustworthy principal are unavailable, the anonymous summary stays closed. No `allowSystemRPC` is requested.
