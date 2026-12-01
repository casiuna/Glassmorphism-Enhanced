# SPDX-License-Identifier: MIT
"""TCP-only TQ catalogue sample (schema 5) plus an optional IP profile lookup.

Never fetches a live target list at runtime: the targets are a fixed snapshot that the
plugin also pins. One job = all route traces + (if configured locally) one IP profile.
"""
import concurrent.futures
import datetime
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# https://tcpquality.ibsgss.uk/getNodes?format=tsv&scope=v4 (2026-11-26), fixed TCP/80.
# 北京 上海 江苏 浙江 广东 山东 湖北 四川 陕西 辽宁 — same order as the plugin's TQ_TARGETS_V5.
TARGETS = {
    'telecom': ('106.37.68.13', '101.226.101.195', '117.62.242.159', '183.131.147.4', '14.22.119.34',
                '140.249.80.180', '171.43.197.25', '118.112.1.150', '113.141.78.120', '42.101.49.95'),
    'unicom': ('221.222.185.232', '58.246.163.108', '112.86.231.143', '60.12.119.66', '122.13.24.8',
               '61.179.132.179', '220.202.13.165', '119.6.217.100', '124.89.67.172', '42.59.0.145'),
    'mobile': ('211.136.25.153', '117.185.117.117', '36.155.201.93', '112.13.92.194', '211.139.145.129',
               '120.221.173.240', '111.48.110.50', '36.133.60.2', '218.200.36.30', '36.143.199.207'),
}
PROFILE = 'tq-tcp'
SCHEMA = 5
MAX_LOOKUPS = 320
CONCURRENCY = 6
PER_TARGET_SECONDS = 14
# Only hops that can decide a route label are sent; everything else stays local.
EVIDENCE_ASNS = frozenset({4134, 4809, 23764, 4837, 9929, 10099, 9808, 58453, 58807})
EVIDENCE_PREFIXES = ('59.43.', '202.97.', '219.158.', '218.105.', '210.51.', '223.120.')
IP_PROFILE_SOURCE = 'net.coffee'
# Default lookup; a private Helper config may point `ipProfile.endpoint` at a compatible mirror.
DEFAULT_IP_ENDPOINT = 'https://ip.net.coffee/api/ip/lookup/{ip}'
IP_PROFILE_LIMIT = 262144
WHOIS = '''import socket,sys
with socket.create_connection(('whois.cymru.com', 43), timeout=4) as s:
 s.settimeout(4)
 s.sendall(b'begin\\n' + sys.stdin.buffer.read(8192) + b'end\\n')
 data=s.makefile('rb').read(65537)
 if len(data)>65536: raise ValueError('oversized response')
 sys.stdout.buffer.write(data)
'''


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.URLError('redirect-rejected')


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def batch_lookup(ips, timeout):
    if not ips:
        return {}
    child = subprocess.run([sys.executable, '-c', WHOIS], input=('\n'.join(ips) + '\n').encode('ascii'),
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout,
                           env={'PATH': '/usr/bin:/bin', 'LANG': 'C'}, check=True)
    result = {}
    for line in child.stdout.decode('ascii').splitlines():
        fields = [v.strip() for v in line.split('|')]
        if len(fields) < 2 or fields[1] not in ips or not all(x.isdecimal() for x in fields[0].split()):
            continue
        values = sorted(set(map(int, fields[0].split())))
        if 0 < len(values) <= 4 and all(0 < a <= 4294967295 for a in values):
            result[fields[1]] = values if fields[1] not in result or result[fields[1]] == values else []
    return result


def evidence_hops(hops, target):
    """Keep only hops that can decide a label: the target, backbone ASNs or backbone prefixes."""
    kept = []
    for ttl, ip, asns in hops:
        relevant = [asn for asn in asns if asn in EVIDENCE_ASNS]
        if ip == target:
            kept.append([ttl, ip, []])
        elif relevant:
            kept.append([ttl, ip, relevant])
        elif not asns and ip.startswith(EVIDENCE_PREFIXES):
            kept.append([ttl, ip, []])
    return kept


def collect(config, runner, legacy, cache, deadline, lookup=batch_lookup, profile=None):
    plan = [(carrier, index, ip) for carrier, ips in TARGETS.items() for index, ip in enumerate(ips)]
    output = {carrier: [None] * len(ips) for carrier, ips in TARGETS.items()}

    def trace(item):
        carrier, index, ip = item
        per_target = min(PER_TARGET_SECONDS, deadline - time.monotonic() - 10)
        raw, status, _ = runner(ip, protocol='tcp', timeout=per_target, cdn_pins=frozenset({ip}), port=80) if per_target > 0 else ('', 'timeout', None)
        hops, reached, overflow = legacy.parse_trace(raw, ip, legacy.AsnEnricher(), deadline)
        rows = [[h['ttl'], h['ips'][0], list(h['asns'])] for h in hops if len(h['ips']) == 1]
        return carrier, index, {'ip': ip, 'status': 'output-limit' if overflow else status,
                                'reached': reached and any(h[1] == ip for h in rows), 'hops': rows}

    with concurrent.futures.ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        for carrier, index, item in pool.map(trace, plan):
            output[carrier][index] = item
    paths = [item for rows in output.values() for item in rows]
    addresses = list(dict.fromkeys(hop[1] for path in paths for hop in path['hops']
                                   if not hop[2] and legacy.public_ip(hop[1]) and hop[1] != path['ip']))
    consent = config.get('cymruEnabled') is True and config.get('cymruConsent') is True
    now = time.time()
    known = {ip: cache[ip]['asns'] for ip in addresses if ip in cache and cache[ip]['expires'] > now}
    pending = [ip for ip in addresses if ip not in known][:MAX_LOOKUPS] if consent else []
    attempted = 0
    lookup_failed = False
    if pending and deadline - time.monotonic() > 0:
        attempted = len(pending)
        try:
            answers = lookup(pending, min(10, deadline - time.monotonic()))
        except (subprocess.SubprocessError, OSError, ValueError):
            lookup_failed = True
            answers = {}
        for ip in pending:
            asns = answers.get(ip, [])
            cache[ip] = {'asns': asns, 'expires': now + (3600 if asns else 300)}
    recent = {ip: row for ip, row in cache.items() if row['expires'] > now}
    for ip in sorted(recent, key=lambda key: recent[key]['expires'], reverse=True)[512:]:
        del recent[ip]
    cache.clear()
    cache.update(recent)
    for path in paths:
        for hop in path['hops']:
            if consent and not hop[2] and hop[1] != path['ip'] and hop[1] in cache:
                hop[2] = list(cache[hop[1]]['asns'])
        path['hops'] = evidence_hops(path['hops'], path['ip'])
    result = {'schema': SCHEMA, 'uuid': config['uuid'], 'city': PROFILE, 'source': 'helper', 'collectedAt': legacy.stamp(),
              'lookups': attempted, 'cacheHits': len(known) if consent else 0, 'lookupFailed': lookup_failed, 'carriers': output}
    if profile is not None:
        result['ipProfile'] = profile
    return result


# ── IP profile (Net.Coffee-compatible JSON) ────────────────────────────────────────────

def egress_ipv4():
    """Source address the kernel would use; a UDP connect sends no packet."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect(('223.5.5.5', 53))
        return sock.getsockname()[0]


def _flag(value):
    return value if isinstance(value, bool) else None


def _country(value):
    return value.lower() if isinstance(value, str) and len(value) == 2 and value.isascii() and value.isalpha() else None


def extract_ip_profile(data, fetched_at):
    """Map a Net.Coffee lookup to the fields the plugin accepts. Score is trust_score only."""
    if not isinstance(data, dict):
        raise ValueError('object required')
    score = data.get('trust_score')
    if isinstance(score, bool) or not isinstance(score, (int, float)) or not 0 <= score <= 100:
        score = None
    asn = data.get('asn')
    asn = asn if isinstance(asn, int) and not isinstance(asn, bool) and 0 < asn <= 4294967295 else None
    isp = data.get('isp') if isinstance(data.get('isp'), str) else data.get('asOrganization')
    isp = (''.join(ch for ch in isp if ch.isprintable())[:80].strip() or None) if isinstance(isp, str) else None
    profile = {
        'source': IP_PROFILE_SOURCE,
        'fetchedAt': fetched_at,
        'trustScore': None if score is None else int(round(score)),
        'countryCode': _country(data.get('countryCode')),
        'registeredCountryCode': _country(data.get('registered_country_code')),
        'isPublicService': _flag(data.get('is_public_service')),
        'isResidential': _flag(data.get('isResidential')),
        'isDatacenter': _flag(data.get('is_datacenter')),
        'isVpn': _flag(data.get('is_vpn')),
        'isProxy': _flag(data.get('is_proxy')),
        'isTor': _flag(data.get('is_tor')),
        'asn': asn,
        'isp': isp,
    }
    # Per-source geolocation countries (e.g. g1/g3/g7) for cross-checking the origin verdict.
    sources = data.get('geo_sources')
    if isinstance(sources, list):
        codes = sorted({code for code in (_country(row.get('country_code')) for row in sources[:16] if isinstance(row, dict)) if code})
        if 0 < len(codes) <= 8:
            profile['geoCountryCodes'] = codes
    if profile['trustScore'] is None and profile['countryCode'] is None and profile['asn'] is None:
        raise ValueError('no usable fields')
    return profile


def ip_profile_settings(config, job=None):
    """Whether to look up this round, and with which endpoint / public IPv4.

    The plugin's per-node checkbox (job `ipProfile`, plugin 0.4.4+) decides. Without that flag
    (older plugins) the presence of a private `ipProfile` block keeps the 0.4.0 behaviour.
    """
    local = config.get('ipProfile') or {}
    wanted = job['ipProfile'] if job is not None and 'ipProfile' in job else 'ipProfile' in config
    if not wanted:
        return None
    return {'endpoint': local.get('endpoint', DEFAULT_IP_ENDPOINT), **({'publicIPv4': local['publicIPv4']} if 'publicIPv4' in local else {})}


def fetch_ip_profile(settings, deadline, opener=None, egress=egress_ipv4, public_ip=None):
    if not settings:
        return None
    fetched_at = stamp()

    def error(code):
        return {'source': IP_PROFILE_SOURCE, 'fetchedAt': fetched_at, 'error': code}

    try:
        ip = settings.get('publicIPv4') or egress()
    except OSError:
        return error('no-public-ipv4')
    if public_ip is None or not public_ip(ip):
        return error('no-public-ipv4')
    remaining = deadline - time.monotonic()
    if remaining <= 1:
        return error('timeout')
    request = urllib.request.Request(settings['endpoint'].replace('{ip}', ip), headers={'Accept': 'application/json', 'User-Agent': 'enhanced-route-helper'}, method='GET')
    opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=min(8, remaining)) as response:
            body = response.read(IP_PROFILE_LIMIT + 1)
    except urllib.error.HTTPError:
        return error('http-error')
    except (TimeoutError, socket.timeout):
        return error('timeout')
    except (urllib.error.URLError, OSError):
        return error('transport-failed')
    if len(body) > IP_PROFILE_LIMIT:
        return error('invalid-response')
    try:
        return extract_ip_profile(json.loads(body), fetched_at)
    except (ValueError, UnicodeDecodeError):
        return error('invalid-response')


def run_job(config, job, runner, legacy, private_reader):
    if config.get('probeProtocols') != ['tcp'] or job['city'] != PROFILE:
        raise ValueError('TQ requires explicit local TCP-only selection')
    deadline = time.monotonic() + max(0, min(164, (job['leaseUntil'] - time.time()*1000)/1000 - 16))
    profile = fetch_ip_profile(ip_profile_settings(config, job), min(deadline, time.monotonic() + 9), public_ip=legacy.public_ip)
    with legacy.runtime(config['tokenFile'], private_reader, os.environ.get('STATE_DIRECTORY')) as state:
        result = collect(config, runner, legacy, state['cache'], deadline, profile=profile)
    bound_result(result, legacy.MAX_RESULT)
    return result


def bound_result(result, limit):
    paths = [row for rows in result['carriers'].values() for row in rows]
    while len(json.dumps(result, separators=(',', ':')).encode()) > limit:
        row = max(paths, key=lambda r: len(json.dumps(r['hops'], separators=(',', ':'))))
        if not row['hops']:
            raise ValueError('TQ result exceeds existing wire limit')
        row.update(status='output-limit', reached=False, hops=[])


def validate_ip_profile_config(value, public_ip):
    """Private, local-only overrides. Endpoint optional (defaults to ip.net.coffee); if given it
    must be https with exactly one {ip}."""
    if not isinstance(value, dict) or set(value) - {'endpoint', 'publicIPv4'}:
        raise ValueError('invalid ipProfile settings')
    endpoint = value.get('endpoint', DEFAULT_IP_ENDPOINT)
    if not isinstance(endpoint, str) or len(endpoint) > 300 or endpoint.count('{ip}') != 1 or any(ch.isspace() or ord(ch) < 32 for ch in endpoint):
        raise ValueError('invalid ipProfile endpoint')
    url = urllib.parse.urlsplit(endpoint.replace('{ip}', '192.0.2.1'))
    if url.scheme != 'https' or not url.hostname or url.username is not None or url.password is not None or url.fragment:
        raise ValueError('https ipProfile endpoint required')
    if 'publicIPv4' in value and not public_ip(value['publicIPv4']):
        raise ValueError('invalid ipProfile publicIPv4')
    return value
