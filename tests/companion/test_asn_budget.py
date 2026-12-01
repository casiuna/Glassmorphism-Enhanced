"""Constructed ASN fairness/security cases. No external WHOIS/DNS/traceroute."""
import contextlib
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('budget_v2', ROOT / 'companion/helper/enhanced_probe_v2.py')
assert spec is not None and spec.loader is not None
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


def paths(length=10, shared=False):
    return [{'_carrier': c, '_target': f'9.9.9.{i+1}', 'protocol': p, 'hops': [{'ttl': j+1, 'ips': [f'8.{1 if shared else i+1}.4.{j+1}'], 'asns': [], 'asnSource': 'none'} for j in range(length)], 'status': 'ok', 'reachedTarget': False} for i, (c, p) in enumerate((c, p) for c in v.CARRIERS for p in v.PROTOCOLS)]


def execute(rows, cache=None, query=None, deadline=None):
    calls = []
    def lookup(ip, timeout):
        calls.append(ip)
        assert 0 < timeout <= 2
        return query(ip, timeout) if query else f'10099 | {ip} | constructed-test'
    enricher = v.AsnEnricher(True, cache=cache, query=lookup)
    with patch.object(v, 'query_cymru', side_effect=AssertionError('network forbidden')):
        v.enrich_paths(rows, enricher, deadline if deadline is not None else time.monotonic()+16)
    return calls


class FairBudget(unittest.TestCase):
    def test_six_paths_all_get_a_turn_and_three_carriers_share_eight(self):
        rows = paths()
        calls = execute(rows)
        self.assertEqual(len(calls), 8)
        self.assertEqual(len(set(calls)), 8)
        self.assertTrue(all(row['asnLookup']['queries'] >= 1 for row in rows))
        per_carrier = [sum(r['asnLookup']['queries'] for r in rows[i:i+2]) for i in range(0,6,2)]
        self.assertEqual(per_carrier, [3,3,2])
        self.assertTrue(all(row['asnLookup']['notQueried'] > 0 for row in rows))
        self.assertEqual(sum(r['asnLookup']['queries'] for r in rows), 8)

    def test_shared_public_ips_deduplicated_and_all_six_paths_benefit(self):
        rows = paths(2, shared=True)
        calls = execute(rows)
        self.assertEqual(len(calls), 2)
        self.assertTrue(all(all(h['asns'] == [10099] for h in row['hops']) for row in rows))
        self.assertEqual(sum(r['asnLookup']['queries'] for r in rows), 2)

    def test_positive_and_negative_cache_used_without_query_or_guess(self):
        rows = paths(2, shared=True)
        cache = {'8.1.4.1': {'asns':[4134], 'expires':time.time()+3600}, '8.1.4.2':{'asns':[], 'expires':time.time()+300}}
        calls = execute(rows, cache)
        self.assertEqual(calls, [])
        self.assertTrue(all(r['hops'][0]['asns'] == [4134] and not r['hops'][1]['asns'] for r in rows))
        self.assertTrue(all(r['asnLookup']['queryFailures'] == 1 and r['asnLookup']['notQueried'] == 0 for r in rows))
        self.assertTrue(all(r['asnLookup']['cacheHits'] == 2 for r in rows))

    def test_expired_cache_requeried_and_source_bound_to_response_ip(self):
        rows = paths(1, shared=True)
        calls = execute(rows, {'8.1.4.1':{'asns':[4809], 'expires':time.time()-1}}, query=lambda ip,t:'4837 | 9.9.9.9 | wrong IP')
        self.assertEqual(len(calls), 1)
        self.assertTrue(all(not r['hops'][0]['asns'] for r in rows))
        self.assertTrue(all(r['asnLookup']['queryFailures'] == 1 for r in rows))

    def test_failure_budget_and_unqueried_are_separate_counts(self):
        rows = paths()
        execute(rows, query=lambda ip,t: (_ for _ in ()).throw(TimeoutError('constructed timeout')))
        for row in rows:
            counts = row['asnLookup']
            self.assertGreater(counts['queryFailures'], 0)
            self.assertGreater(counts['budgetExhausted'], 0)
            self.assertEqual(counts['notQueried'], counts['budgetExhausted'])
            self.assertEqual(counts['failures'], counts['queryFailures']+counts['notQueried'])
            self.assertTrue(all(not h['asns'] for h in row['hops']))

    def test_expired_deadline_is_not_a_query_failure_or_budget_exhaustion(self):
        rows = paths()
        self.assertEqual(execute(rows, deadline=time.monotonic()-1), [])
        self.assertTrue(all(r['asnLookup']['queryFailures'] == 0 and r['asnLookup']['budgetExhausted'] == 0 and r['asnLookup']['notQueried'] == 10 for r in rows))

    def test_no_lookups_for_private_reserved_ipv6_or_prefix_guess(self):
        rows = paths(1)
        for row in rows:
            row['hops'] = [{'ttl':i+1,'ips':[ip], 'asns':[], 'asnSource':'none'} for i,ip in enumerate(['10.0.0.1','127.0.0.1','192.0.2.1','224.0.0.1','::1'])]
        self.assertEqual(execute(rows), [])
        self.assertTrue(all(not h['asns'] for r in rows for h in r['hops']))

    def test_existing_traceroute_asn_is_not_overwritten_or_queried(self):
        rows = paths(1)
        for row in rows:
            row['hops'][0].update(asns=[4837], asnSource='traceroute')
        self.assertEqual(execute(rows), [])
        self.assertTrue(all(r['hops'][0]['asns'] == [4837] for r in rows))

    def test_known_cache_still_works_after_budget_exhausted(self):
        rows = paths(1)
        enrich = v.AsnEnricher(True, cache={'8.1.4.1':{'asns':[10099], 'expires':time.time()+3600}})
        enrich.queries = 8
        v.enrich_paths(rows, enrich, time.monotonic()+16)
        self.assertEqual(rows[0]['hops'][0]['asns'], [10099])
        self.assertEqual(rows[0]['asnLookup']['queries'], 0)
        self.assertEqual(rows[1]['asnLookup']['budgetExhausted'], 1)

    def test_enabled_collector_remains_lease_bounded_with_six_trace_timeouts(self):
        start = time.monotonic()
        clock = [start]
        limits = []
        def runner(target, **kwargs):
            limits.append(kwargs['timeout'])
            clock[0] += kwargs['timeout']
            return '', 'timeout'
        enrich = v.AsnEnricher(True, query=lambda ip,t: (_ for _ in ()).throw(AssertionError('no IPs')))
        targets = {'beijing':['9.9.9.1','9.9.9.2','9.9.9.3']}
        with patch.object(v.time, 'monotonic', side_effect=lambda:clock[0]):
            result = v.collect('00000000-0000-4000-8000-000000000001','beijing',list(v.PROTOCOLS),targets,runner,enricher=enrich,deadline=start+164)
        self.assertEqual(len(limits),6)
        self.assertLessEqual(sum(limits),148)
        self.assertTrue(all(0 < t <= 25 for t in limits))
        self.assertLessEqual(len(json.dumps(result).encode()),v.MAX_RESULT)

    def test_cdn_live_result_uses_same_batch_budget_and_strict_plugin_normalizer(self):
        profile = {c:{'hostname':h,'udpPort':80,'tcpPort':80} for c,h in v.CDN_HOSTS.items()}
        at = v.stamp()
        dns = {c:{'hostname':profile[c]['hostname'],'addresses':[f'9.9.9.{i+1}'],'selectedIPv4':f'9.9.9.{i+1}','resolvedAt':at} for i,c in enumerate(v.CARRIERS)}
        records = []
        for i,(c,p) in enumerate((c,p) for c in v.CARRIERS for p in v.PROTOCOLS):
            text = '\n'.join(f'{j+1} 8.{i+1}.4.{j+1} 1 ms' for j in range(10))
            records.append({'carrier':c,'protocol':p,'hostname':profile[c]['hostname'],'target':dns[c]['selectedIPv4'],'port':80,'stdoutStderrCombined':text,'rawSha256':hashlib.sha256(text.encode()).hexdigest(),'executionStatus':'ok','exitCode':0,'finishedAt':at})
        enrich = v.AsnEnricher(True,query=lambda ip,t:f'10099 | {ip}')
        uuid = '00000000-0000-4000-8000-000000000001'
        value = v.cdn_result({'uuid':uuid,'cdnTargets':{'hubei-cdn':profile}},dns,records,at,'helper',{'uuid':uuid,'city':'hubei-cdn','collectedAt':at},enricher=enrich)
        self.assertEqual(enrich.queries,8)
        self.assertTrue(all(r['asnLookup']['queries'] >= 1 for pairs in value['carriers'].values() for r in pairs.values()))
        code = "const fs=require('node:fs'),p=require('./companion/enhanced-route-probe/protocol.cjs');const r=JSON.parse(fs.readFileSync(0,'utf8'));const out=p.normalizeResult(r,r.uuid,r.city,Date.parse(r.collectedAt));process.stdout.write(JSON.stringify(out))"
        result = subprocess.run(['node','-e',code],cwd=ROOT,input=json.dumps(value),text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(result.stdout),value)
        self.assertLess(len(json.dumps(value).encode()),14000)


if __name__ == '__main__':
    unittest.main()
