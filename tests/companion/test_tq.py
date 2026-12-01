import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error

ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / 'companion/helper'
sys.path.insert(0, str(HELPER))


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HELPER / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


tq = load('enhanced_probe_tq', 'enhanced_probe_tq.py')
legacy = load('enhanced_probe_v2', 'enhanced_probe_v2.py')
helper = load('enhanced_route_helper', 'enhanced_route_helper.py')
UUID = '00000000-0000-4000-8000-000000000001'
SAMPLE = json.loads((ROOT / 'tests/companion/fixtures/netcoffee-1.1.1.1.json').read_text())


def node(script, payload):
    """Run the real plugin normalizer/tally on a helper result."""
    code = "const p=require(process.argv[1]);const input=JSON.parse(require('fs').readFileSync(0,'utf8'));" + script
    out = subprocess.run(['node', '-e', code, str(ROOT / 'companion/enhanced-route-probe/protocol.cjs')],
                         input=json.dumps(payload).encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
    return json.loads(out.stdout)


def trace_text(hops, target, reach=True):
    lines = [f' {ttl}  {ip}  1.000 ms' for ttl, ip in hops]
    if reach:
        lines.append(f' {len(hops) + 1}  {target}  2.000 ms')
    return '\n'.join(lines)


class TargetsTests(unittest.TestCase):
    def test_helper_and_plugin_pin_the_same_ten_targets(self):
        plugin = node("process.stdout.write(JSON.stringify(p.TQ_TARGETS_V5))", {})
        self.assertEqual({k: list(v) for k, v in tq.TARGETS.items()}, plugin)
        self.assertTrue(all(len(v) == 10 and len(set(v)) == 10 for v in tq.TARGETS.values()))
        self.assertTrue(all(legacy.public_ip(ip) for ips in tq.TARGETS.values() for ip in ips))


class CollectTests(unittest.TestCase):
    def make_runner(self, paths, delay=0.0, calls=None):
        lock = threading.Lock()

        def runner(ip, protocol, timeout, cdn_pins, port):
            assert protocol == 'tcp' and port == 80 and cdn_pins == frozenset({ip}) and 0 < timeout <= tq.PER_TARGET_SECONDS
            if calls is not None:
                with lock:
                    calls.append(ip)
            time.sleep(delay)
            hops, reach, status = paths.get(ip, ([], True, 'ok'))
            return trace_text(hops, ip, reach), status, 0
        return runner

    def test_schema5_result_keeps_order_filters_evidence_and_passes_plugin(self):
        t, u, m = tq.TARGETS['telecom'], tq.TARGETS['unicom'], tq.TARGETS['mobile']
        paths = {
            # CN2 hop by prefix; unrelated transit hops are dropped from the wire.
            t[3]: ([(1, '10.0.0.1'), (2, '4.68.1.9'), (3, '59.43.8.1')], True, 'ok'),
            # Partial path (target never answered) still carries 9929 evidence.
            u[5]: ([(1, '4.68.1.7'), (2, '218.105.2.1')], False, 'timeout'),
            m[0]: ([(1, '223.120.1.1')], True, 'ok'),
        }
        result = tq.collect({'uuid': UUID}, self.make_runner(paths), legacy, {}, time.monotonic() + 160)
        self.assertEqual(result['schema'], 5)
        for carrier, ips in tq.TARGETS.items():
            self.assertEqual([row['ip'] for row in result['carriers'][carrier]], list(ips))
        self.assertEqual(result['carriers']['telecom'][3]['hops'], [[3, '59.43.8.1', []], [4, t[3], []]])
        self.assertEqual(result['carriers']['unicom'][5]['hops'], [[2, '218.105.2.1', []]])
        self.assertFalse(result['carriers']['unicom'][5]['reached'])
        labels = node("const r=p.normalizeResult(input,'%s','tq-tcp',Date.parse(input.collectedAt));process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(p.tallyTq(r)).map(([k,v])=>[k,v.label]))))" % UUID, result)
        self.assertEqual(labels, {'telecom': 'CN2GIA', 'unicom': '9929', 'mobile': 'CMI'})

    def test_thirty_targets_run_concurrently_within_the_lease(self):
        calls = []
        started = time.monotonic()
        tq.collect({'uuid': UUID}, self.make_runner({}, delay=0.2, calls=calls), legacy, {}, time.monotonic() + 160)
        self.assertEqual(len(calls), 30)
        # 30 x 0.2 s serial would be 6 s; six workers should need about 1 s.
        self.assertLess(time.monotonic() - started, 3)

    def test_asn_lookup_applies_only_with_consent_and_keeps_only_backbone_asns(self):
        t = tq.TARGETS['telecom'][0]
        paths = {t: ([(1, '4.68.1.9'), (2, '154.54.1.20')], True, 'ok')}
        answers = {'4.68.1.9': [174], '154.54.1.20': [4809]}
        lookup = lambda ips, timeout: {ip: answers[ip] for ip in ips if ip in answers}
        cache = {}
        with_consent = tq.collect({'uuid': UUID, 'cymruEnabled': True, 'cymruConsent': True}, self.make_runner(paths), legacy, cache, time.monotonic() + 160, lookup=lookup)
        self.assertEqual(with_consent['carriers']['telecom'][0]['hops'], [[2, '154.54.1.20', [4809]], [3, t, []]])
        self.assertEqual(with_consent['lookups'], 2)
        without = tq.collect({'uuid': UUID}, self.make_runner(paths), legacy, {}, time.monotonic() + 160, lookup=lookup)
        self.assertEqual(without['carriers']['telecom'][0]['hops'], [[3, t, []]])
        self.assertEqual(without['lookups'], 0)

    def test_full_result_fits_the_existing_wire_limit(self):
        many = [(i, f'59.43.{i}.1') for i in range(1, 19)]
        paths = {ip: (many, True, 'ok') for ips in tq.TARGETS.values() for ip in ips}
        profile = tq.extract_ip_profile(SAMPLE, tq.stamp())
        result = tq.collect({'uuid': UUID}, self.make_runner(paths), legacy, {}, time.monotonic() + 160, profile=profile)
        tq.bound_result(result, legacy.MAX_RESULT)
        self.assertLessEqual(len(json.dumps(result, separators=(',', ':')).encode()), legacy.MAX_RESULT)


class Opener:
    def __init__(self, body=None, error=None):
        self.body, self.error, self.urls = body, error, []

    def open(self, request, timeout):
        self.urls.append(request.full_url)
        if self.error:
            raise self.error
        return io.BytesIO(self.body)


class IpProfileTests(unittest.TestCase):
    settings = {'endpoint': 'https://ip.net.coffee/api/ip/lookup/{ip}'}

    def test_sample_maps_trust_score_and_country_codes_only(self):
        profile = tq.extract_ip_profile(SAMPLE, '2026-11-26T00:00:00.000Z')
        self.assertEqual(profile['trustScore'], 41)
        self.assertEqual((profile['countryCode'], profile['registeredCountryCode']), ('au', 'au'))
        self.assertIs(profile['isPublicService'], True)
        self.assertIs(profile['isDatacenter'], True)
        self.assertEqual(profile['asn'], 13335)
        self.assertEqual(profile['isp'], 'Cloudflare, Inc.')
        self.assertNotIn('ip', profile)
        self.assertEqual(profile['geoCountryCodes'], ['au'])
        # An ordinary datacenter IP: no is_public_service key, geo sources agree with registration.
        ordinary = {k: v for k, v in SAMPLE.items() if k not in ('is_public_service', 'public_service')}
        ordinary['geo_sources'] = [{'src': 'g1', 'country_code': 'nl'}, {'src': 'g3', 'country_code': 'NL'}, {'src': 'g7', 'country_code': None}]
        ordinary.update(countryCode='nl', registered_country_code='nl')
        mapped = tq.extract_ip_profile(ordinary, '2026-11-26T00:00:00.000Z')
        self.assertIsNone(mapped['isPublicService'])
        self.assertEqual(mapped['geoCountryCodes'], ['nl'])
        self.assertEqual(node("process.stdout.write(JSON.stringify(p.ipOrigin(p.normalizeIpProfile(input, Date.parse(input.fetchedAt)))))", mapped), 'native')
        # The plugin accepts it, and a public anycast address is never labelled 原生.
        origin = node("process.stdout.write(JSON.stringify(p.ipOrigin(p.normalizeIpProfile(input, Date.parse(input.fetchedAt)))))", profile)
        self.assertEqual(origin, 'unknown')

    def test_fetch_uses_egress_and_reports_bounded_errors(self):
        opener = Opener(json.dumps(SAMPLE).encode())
        ok = tq.fetch_ip_profile(self.settings, time.monotonic() + 9, opener=opener, egress=lambda: '45.11.12.13', public_ip=legacy.public_ip)
        self.assertEqual(ok['trustScore'], 41)
        self.assertEqual(opener.urls, ['https://ip.net.coffee/api/ip/lookup/45.11.12.13'])
        nat = tq.fetch_ip_profile(self.settings, time.monotonic() + 9, opener=opener, egress=lambda: '10.0.0.5', public_ip=legacy.public_ip)
        self.assertEqual(nat['error'], 'no-public-ipv4')
        forced = tq.fetch_ip_profile({**self.settings, 'publicIPv4': '45.11.12.14'}, time.monotonic() + 9, opener=opener, egress=lambda: '10.0.0.5', public_ip=legacy.public_ip)
        self.assertNotIn('error', forced)
        denied = tq.fetch_ip_profile(self.settings, time.monotonic() + 9, opener=Opener(error=urllib.error.HTTPError('u', 403, 'x', {}, None)), egress=lambda: '45.11.12.13', public_ip=legacy.public_ip)
        self.assertEqual(denied['error'], 'http-error')
        garbage = tq.fetch_ip_profile(self.settings, time.monotonic() + 9, opener=Opener(b'<html>'), egress=lambda: '45.11.12.13', public_ip=legacy.public_ip)
        self.assertEqual(garbage['error'], 'invalid-response')
        self.assertIsNone(tq.fetch_ip_profile(None, time.monotonic() + 9, public_ip=legacy.public_ip))
        for profile in (ok, nat, denied, garbage):
            node("p.normalizeIpProfile(input, Date.parse(input.fetchedAt));process.stdout.write('true')", profile)

    def test_panel_checkbox_decides_and_net_coffee_is_the_default(self):
        job_on, job_off = {'ipProfile': True}, {'ipProfile': False}
        self.assertEqual(tq.ip_profile_settings({}, job_on), {'endpoint': tq.DEFAULT_IP_ENDPOINT})
        self.assertIsNone(tq.ip_profile_settings({'ipProfile': {}}, job_off))
        private = {'ipProfile': {'endpoint': 'https://mirror.example.test/network/ip/{ip}', 'publicIPv4': '45.11.12.14'}}
        self.assertEqual(tq.ip_profile_settings(private, job_on), private['ipProfile'])
        # Older plugins send no flag: a private ipProfile block keeps the 0.4.0 behaviour.
        self.assertEqual(tq.ip_profile_settings({'ipProfile': {}}, {}), {'endpoint': tq.DEFAULT_IP_ENDPOINT})
        self.assertIsNone(tq.ip_profile_settings({}, {}))
        self.assertEqual(tq.DEFAULT_IP_ENDPOINT, 'https://ip.net.coffee/api/ip/lookup/{ip}')

    def test_endpoint_validation(self):
        good = {'endpoint': 'https://ip.example.test/network/ip/{ip}'}
        self.assertEqual(tq.validate_ip_profile_config(good, legacy.public_ip), good)
        self.assertEqual(tq.validate_ip_profile_config({}, legacy.public_ip), {})
        self.assertEqual(tq.validate_ip_profile_config({'publicIPv4': '45.11.12.14'}, legacy.public_ip), {'publicIPv4': '45.11.12.14'})
        for bad in ({'endpoint': 'http://ip.example.test/{ip}'}, {'endpoint': 'https://ip.example.test/'},
                    {'endpoint': 'https://ip.example.test/{ip}/{ip}'}, {'endpoint': 'https://u:p@ip.example.test/{ip}'},
                    {'endpoint': 'https://ip.example.test/{ip}', 'publicIPv4': '10.1.1.1'},
                    {'endpoint': 'https://ip.example.test/{ip}', 'extra': 1}):
            with self.assertRaises(ValueError):
                tq.validate_ip_profile_config(bad, legacy.public_ip)

    def test_read_config_requires_tq_policy_for_ip_profile(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, 'helper.json')
            base = {'panel': 'https://komari.example.test', 'uuid': UUID, 'tokenFile': '/etc/enhanced-route-helper/agent-token', 'enabled': True,
                    'probeProtocols': ['tcp'], 'ipProfile': {'endpoint': 'https://ip.example.test/{ip}'}}

            def write(data):
                path.write_text(json.dumps(data))
                os.chmod(path, 0o600)
            write(base)
            with self.assertRaises(helper.HelperError):
                helper.read_config(str(path), None)
            write({**base, 'tqTcp': True})
            self.assertEqual(helper.read_config(str(path), None)['ipProfile']['endpoint'], 'https://ip.example.test/{ip}')
            write({**base, 'tqTcp': True, 'ipProfile': {'endpoint': 'http://ip.example.test/{ip}'}})
            with self.assertRaises(helper.HelperError):
                helper.read_config(str(path), None)


if __name__ == '__main__':
    unittest.main()
