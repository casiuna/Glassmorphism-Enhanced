#!/usr/bin/env python3
"""Offline before/after review. Constructed cases and private captures stay separate.

Requires Node with TypeScript stripping and git. No DNS, traceroute, SSH, WHOIS,
panel access, source commits, tags or asset downloads. Output is ignored evidence.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
BASELINE = '0332d5f7c73f7994ba21c01e4b739d04835120b1'


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--capture-dir', type=Path)
    parser.add_argument('--out', type=Path, default=ROOT / 'test-results/candidate-route-accuracy/offline-review.json')
    args = parser.parse_args()
    report = {'baselineCommit': BASELINE, 'externalQueries': 0, 'productionAccess': False, 'constructed': {}, 'historicalNerwen': None, 'currentProductionRounds': {'rawReportsAvailable': False, 'source': 'user-provided narrative only; not a full replay', 'independentCymruQueries': {'attempted': 8, 'succeeded': 7, 'failed': 1, 'failedIP': '219.158.71.177'}, 'joinedIntoTraceroutes': False}}
    with tempfile.TemporaryDirectory(prefix='route-accuracy-', dir=os.environ.get('TMPDIR')) as temp:
        directory = Path(temp)
        for name in ['companion/helper/enhanced_probe_v2.py', 'src/utils/returnRouteClassification.ts']:
            (directory / Path(name).name).write_bytes(subprocess.check_output(['git','show',f'{BASELINE}:{name}'], cwd=ROOT))
        before = load(directory / 'enhanced_probe_v2.py', 'before_probe')
        after = load(ROOT / 'companion/helper/enhanced_probe_v2.py', 'after_probe')
        cases = []
        for carrier, seq, reached in [('telecom',[10099],False),('telecom',[10099,4837],True),('mobile',[4837],True),('telecom',[4134,4134],True),('mobile',[9808,9808],True),('telecom',[4809,4809],True),('unicom',[10099,0,4837],False)]:
            cases.append({'source':'CONSTRUCTED; not trial-node','carrier':carrier,'hops':[{'ttl':i+1,'asns':[n] if n else []} for i,n in enumerate(seq)],'reachedTarget':reached})
        classify_code = "const [before,after]=await Promise.all(process.argv.slice(1).map(p=>import(p)));let s='';for await(const c of process.stdin)s+=c;const rows=JSON.parse(s);process.stdout.write(JSON.stringify(rows.map(r=>({...r,before:before.classifyReturnRoute(r.carrier,r.hops,r.reachedTarget),after:after.classifyReturnRoute(r.carrier,r.hops,r.reachedTarget)}))))"
        def classify(rows):
            result = subprocess.run(['node','--input-type=module','-e',classify_code,(directory/'returnRouteClassification.ts').as_uri(),(ROOT/'src/utils/returnRouteClassification.ts').as_uri()], input=json.dumps(rows), text=True, capture_output=True, check=True)
            return json.loads(result.stdout)
        report['constructed']['classification'] = classify(cases)
        target_ips = ['9.9.9.1','9.9.9.2','9.9.9.3']
        for label, module in [('before',before),('after',after)]:
            def runner(target, protocol, timeout):
                i = target_ips.index(target)*2 + (protocol == 'tcp')
                return '\n'.join(f'{j+1} 8.{i+1}.4.{j+1} 1 ms' for j in range(10)), 'ok'
            enrich = module.AsnEnricher(True, query=lambda ip,t:f'10099 | {ip} | CONSTRUCTED')
            value = module.collect('00000000-0000-4000-8000-000000000001','beijing',['udp','tcp'],{'beijing':target_ips},runner,enricher=enrich)
            rows = [{'carrier':c,'protocol':p,'queries':r['asnLookup']['queries'],'backboneSeen':any(h['asns'] for h in r['hops']),'diagnostics':r['asnLookup']} for c,pairs in value['carriers'].items() for p,r in pairs.items()]
            report['constructed'][label+'Budget'] = {'source':'CONSTRUCTED 60 unique public responses; fake WHOIS succeeds; not live accuracy','queries':enrich.queries,'rows':rows,'pathsWithEvidence':sum(r['backboneSeen'] for r in rows)}
        assert report['constructed']['beforeBudget']['queries'] == report['constructed']['afterBudget']['queries'] == 8
        assert report['constructed']['afterBudget']['pathsWithEvidence'] == 6
        if args.capture_dir:
            records = json.loads((args.capture_dir/'trace-records.json').read_text())
            parsed = []
            for record in records:
                text = record['stdoutStderrCombined']
                assert len(text.encode()) <= 65536
                assert hashlib.sha256(text.encode()).hexdigest() == record['rawSha256']
                old = before.parse_trace(text,record['target'],before.AsnEnricher(False),time.monotonic())
                new = after.parse_trace(text,record['target'],after.AsnEnricher(False),time.monotonic())
                assert old == new
                parsed.append({'source':'HISTORICAL trial-node 2026-11-13 in-memory capture; NOT current production rounds','carrier':record['carrier'],'protocol':record['protocol'],'hops':new[0],'reachedTarget':new[1],'rawSha256':record['rawSha256'],'finishedAt':record['finishedAt']})
            rows = classify(parsed)
            assert len(rows) == 6 and all(not h['asns'] for r in rows for h in r['hops'])
            assert all(r['before']['label'] == r['after']['label'] == '未知' for r in rows)
            report['historicalNerwen'] = {'rawHashesVerified':len(rows),'exactParserMatches':len(rows),'reached':sum(r['reachedTarget'] for r in rows),'externalQueries':0,'asnSupplemented':False,'rows':rows}
        args.out.parent.mkdir(parents=True,exist_ok=True)
        args.out.write_text(json.dumps(report,ensure_ascii=False,indent=2))
        print(json.dumps({'report':str(args.out),'constructedCases':len(cases),'budgetBefore':[r['queries'] for r in report['constructed']['beforeBudget']['rows']],'budgetAfter':[r['queries'] for r in report['constructed']['afterBudget']['rows']],'historicalRawReplayed':len(report['historicalNerwen']['rows']) if report['historicalNerwen'] else 0,'currentProductionRoundsReplayed':False,'externalQueries':0},ensure_ascii=False))


if __name__ == '__main__':
    main()
