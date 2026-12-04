#!/usr/bin/env python3
"""Benchmark AI modelov na domenskih nalogah Roksal WPC Studio.

Za vsak model izmeri tri naloge, ki jih sistem resnično potrebuje:
  T1 intent  – strukturiran JSON predlog (shema parametrov)
  T2 explain – kratko pojasnilo v slovenščini
  T3 review  – strukturiran strokovni pregled projekta

Meri: veljavnost JSON, pravilnost ključev, slovenščino, konciznost, hitrost.
Rezultat: tabela + priporočilo usmerjanja nalog (task routing).

Uporaba: python3 benchmark/ai-benchmark.py   (ključi iz server/*.txt ali okolja)
"""
import concurrent.futures as cf
import json
import os
import re
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_key(env, fname):
    k = os.environ.get(env, '').strip()
    if k:
        return k
    try:
        with open(os.path.join(ROOT, 'server', fname)) as f:
            return f.read().strip()
    except OSError:
        return ''


KADO = load_key('KADO_API_KEY', 'kado_key.txt')
CROW = load_key('CROW_API_KEY', 'crow_key.txt')

MODELS = [
    ('kado', 'kado'),
    ('kado', 'kado-overflow'),
    ('crow', 'nemotron-3.5-super-vl:free'),
    ('crow', 'nemotron-3.5-lightning-30b-a3b:free'),
    ('crow', 'nemotron-3.5-bolt-e4b:free'),
    ('crow', 'deepseek-v4-flash-0731:free'),
    ('crow', 'minimax-m3.1-flash:free'),
    ('crow', 'mistral-large-4-1t-a52b:free'),
    ('crow', 'ernie-5.5-flash-preview:free'),
    ('crow', 'nemotron-3-ultra-550b-a55b:free'),
]

BASE = {'kado': 'https://api.kado.so/v1', 'crow': 'https://crowllm.com/v1'}
KEYS = {'kado': KADO, 'crow': CROW}
UA = {'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) RoksalWPCStudio/1.0', 'Content-Type': 'application/json'}

INTENT_SYSTEM = (
    'Vrni SAMO veljaven JSON: {"module":"wpcfence|deck|stairs|facade|null","title":"...","params":{...},"explain":"..."}. '
    'KLJUČI NATANČNO (brez sufiksov): height, length, width, gap, segments ([{length,angle,slope}]), gates ([{segment,pos,width}]). '
    'Mere v mm. Vedno dodaj, da nosilnost potrdi statik.'
)
REVIEW_SYSTEM = (
    'Vrni SAMO veljaven JSON: {"verdict":"stavek","strengths":[],"risks":[{"title","detail","severity"}],'
    '"suggestions":[{"title","detail"}],"questions":[]}. Največ 3 tveganja, 3 predlogi, 2 vprašanji; opisi do 15 besed. '
    'Vedno dodaj, da nosilnost potrdi statik.'
)
TASKS = {
    'intent': (INTENT_SYSTEM, 'Naredi ograjo 8 m, visoko 1800 mm, z vrati 1000 mm.', True),
    'explain': ('Pojasni problem kratko v slovenščini (največ 120 besed).', 'Pojasni, zakaj je reža med WPC deskami na terasi pomembna in kakšna naj bo.', False),
    'review': (REVIEW_SYSTEM, 'PODATKI: ograja length=8400, height=1800, posts=6; terasa area=24; kontrola: 9 ok, 2 ocenjeno, 1 pregled.', True),
}


def call(provider, model, system, user, json_mode, max_tokens=800, retries=2):
    payload = {'model': model, 'max_tokens': max_tokens,
               'messages': [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}]}
    if json_mode:
        payload['response_format'] = {'type': 'json_object'}
    if provider == 'kado':
        payload['safety_identifier'] = 'a' * 32
    req = urllib.request.Request(BASE[provider] + '/chat/completions',
                                 data=json.dumps(payload).encode(), headers={**UA, 'Authorization': 'Bearer ' + KEYS[provider]})
    t0 = time.time()
    last = ''
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                d = json.loads(resp.read().decode())
            return {'content': d['choices'][0]['message'].get('content') or '',
                    'sec': round(time.time() - t0, 1),
                    'finish': d['choices'][0].get('finish_reason')}
        except Exception as e:
            last = str(e)[:80]
            if '429' in last or '402' in last or '502' in last or '503' in last:
                time.sleep(4 + attempt * 6)  # zasedena pot – počakaj in poskusi znova
                continue
            break
    return {'error': last, 'sec': round(time.time() - t0, 1)}


def extract_json(text):
    try:
        return json.loads(re.sub(r'^```(?:json)?|```$', '', text.strip(), flags=re.M).strip())
    except Exception:
        pass
    start = text.find('{')
    while start >= 0:
        depth, in_str, esc = 0, False, False
        for i in range(start, len(text)):
            ch = text[i]
            if esc:
                esc = False
                continue
            if ch == '\\':
                esc = True
                continue
            if ch == '"':
                in_str = not in_str
            if in_str:
                continue
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start:i + 1])
                    except Exception:
                        break
        return None
    return None


SL_MARKERS = re.compile(r'\b(ter|kater|zakaj|je|so|za|pri|med|naj|lahko|mora|raztez|voda|monta)', re.I)


def score_task(task, r):
    if 'error' in r:
        return 0.0, [r['error']]
    c, notes = r['content'], []
    s = 0.0
    if task in ('intent', 'review'):
        j = extract_json(c)
        if not j:
            return 0.0, ['neveljaven JSON']
        s += 0.45
        if task == 'intent':
            keys_ok = all(k in j for k in ('module', 'title', 'params', 'explain'))
            if keys_ok:
                s += 0.2
            params = j.get('params') or {}
            good = sum(1 for k in params if re.fullmatch(r'[a-zA-Z]+', k))
            if params and good == len(params):
                s += 0.15
            if 'statik' in json.dumps(j, ensure_ascii=False).lower():
                s += 0.1
        else:
            for k in ('verdict', 'risks', 'suggestions'):
                if k in j:
                    s += 0.1
            if 'statik' in json.dumps(j, ensure_ascii=False).lower():
                s += 0.1
    else:
        words = c.split()
        if 20 <= len(words) <= 220:
            s += 0.35
        elif words:
            s += 0.15
        if SL_MARKERS.search(c):
            s += 0.25
        low = c.lower()
        if any(w in low for w in ('raztez', 'voda', 'vlag', 'montaž', '5 mm', '4', '6 mm')):
            s += 0.2
        if 'statik' in low:
            s += 0.1
        if '```' not in c and '<' not in c:
            s += 0.1
    if r.get('finish') == 'length':
        s *= 0.7
        notes.append('odrezano')
    if r['sec'] < 5:
        s += 0.05
    return round(min(1.0, s), 2), notes


def run_one(args):
    provider, model, task = args
    system, user, json_mode = TASKS[task]
    r = call(provider, model, system, user, json_mode)
    s, notes = score_task(task, r)
    return {'provider': provider, 'model': model, 'task': task, 'score': s,
            'sec': r.get('sec'), 'notes': ';'.join(notes)}


def main():
    if not KADO or not CROW:
        sys.exit('Manjkajo ključi (server/*.txt ali okolje).')
    jobs = [(p, m, t) for (p, m) in MODELS for t in TASKS]
    print(f'Benchmark: {len(MODELS)} modelov × {len(TASKS)} nalog = {len(klicev) if False else len(jobs)} klicev …')
    results = []
    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        for res in ex.map(run_one, jobs):
            results.append(res)
            print(f"  {res['provider']}/{res['model']:<40} {res['task']:<8} ocena {res['score']:.2f}  {res['sec']}s {res['notes']}")

    # povzetek: povprečna ocena po modelu in najboljši model po nalogi
    print('\n=== POVPZETEK PO MODELIH (povprečje 3 nalog) ===')
    by_model = {}
    for r in results:
        by_model.setdefault((r['provider'], r['model']), []).append(r['score'])
    ranked = sorted(by_model.items(), key=lambda kv: -sum(kv[1]) / len(kv[1]))
    for (p, m), scores in ranked:
        print(f'  {sum(scores)/len(scores):.2f}  {p}/{m}')

    print('\n=== NAJBAJŠI PO NALOGAH (task routing) ===')
    routing = {}
    for task in TASKS:
        best = sorted([r for r in results if r['task'] == task], key=lambda r: (-r['score'], r['sec']))
        routing[task] = [f"{r['provider']}:{r['model']}" for r in best[:4] if r['score'] > 0]
        print(f'  {task:<8} → ' + ' , '.join(routing[task]))

    out = os.path.join(ROOT, 'benchmark', 'ai-benchmark-results.json')
    with open(out, 'w') as f:
        json.dump({'results': results, 'routing': routing}, f, ensure_ascii=False, indent=1)
    print(f'\nShranjeno: {out}')


if __name__ == '__main__':
    main()
