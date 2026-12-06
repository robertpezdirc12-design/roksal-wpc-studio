#!/usr/bin/env python3
"""Roksal WPC Studio – strežnik za predogled + poenoten AI posrednik.

Ponudnika: Kado (api.kado.so) in CrowLLM (crowllm.com). Ključa živita IZKLJUČNO
na strežniški strani (server/*.txt ali okoljski spremenljivki) in nikoli ne prideta
do odjemalca. Vsi odgovori so sanitizirani (oglasni bloki, notranji zapisi orodij,
sledi razmisleka), sistemsko navodilo s shemo JSON pa strežnik pripne sam.

Poti:
  GET  /api/ai/health          -> stanje ponudnikov
  GET  /api/ai/models          -> seznami modelov obeh ponudnikov (predpomnilnik 5 min)
  POST /api/ai/chat            -> {provider, model, messages, safety_id, max_tokens, ...}
  POST /api/kado/chat/completions -> združljivostna oznaka za provider=kado
"""
import base64
import hashlib
import hmac
import http.server
import json
import os
import re
import socketserver
import time
import urllib.parse
import urllib.request
import urllib.error

ROOT = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv():
    env_path = os.path.join(ROOT, '.env')
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, 'r', encoding='utf-8') as f:
            for line in f:
                s = line.strip()
                if not s or s.startswith('#') or '=' not in s:
                    continue
                k, v = s.split('=', 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v
    except OSError:
        pass


_load_dotenv()
PORT = int(os.environ.get('PORT', '8000'))


def load_key(env, filename):
    key = os.environ.get(env, '').strip()
    if key:
        return key
    try:
        with open(os.path.join(ROOT, 'server', filename), 'r', encoding='utf-8') as f:
            return f.read().strip()
    except OSError:
        return ''


PROVIDERS = {
    'kado': {
        'base': 'https://api.kado.so/v1',
        'key': load_key('KADO_API_KEY', 'kado_key.txt'),
        'needs_sid': True,
        'default_model': 'kado',
    },
    'crow': {
        'base': 'https://crowllm.com/v1',
        'key': load_key('CROW_API_KEY', 'crow_key.txt'),
        'needs_sid': False,
        'default_model': 'nemotron-3.5-bolt-e4b:free',
    },
}

MODEL_ALLOWLIST = {
    'kado': ['kado', 'kado-overflow'],
    'crow': ['nemotron-3.5-bolt-e4b:free', 'nemotron-3.5-super-vl:free'],
}
IMAGE_DATA_URL_RE = re.compile(r'^data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$')

# ---- sanitizacija odgovorov ----
AD_BLOCK = re.compile(r'<kado_ad_context[^>]*>.*?</kado_ad_context>', re.S | re.I)
DROP_KEYS = {'tool_calls', 'prompt_filter_results', 'reasoning', 'reasoning_content'}


def sanitize_text(s):
    if not isinstance(s, str):
        return s
    s = AD_BLOCK.sub('', s)
    s = re.sub(r'<[^<>]*>', lambda t: t.group(0) if re.fullmatch(r'</?\s*(b|i|br|strong|em)\s*/?>', t.group(0), re.I) else '', s)
    return s.strip()


def sanitize_payload(obj):
    if isinstance(obj, str):
        return sanitize_text(obj)
    if isinstance(obj, list):
        return [sanitize_payload(x) for x in obj]
    if isinstance(obj, dict):
        return {k: sanitize_payload(v) for k, v in obj.items() if k not in DROP_KEYS}
    return obj


# ---- registri sistemskih navodil (prompt_id jih izbere) ----
REVIEW_PROMPT = (
    'Ti si izkušen projektant WPC konstrukcij s 20 leti prakse. Preglej podatke '
    'projekta (konstrukcije, dimenzije, količine, rezultate kontrole) in pripravi '
    'strokovni pregled. Vrni SAMO veljaven JSON: '
    '{"verdict": "en stavek skupne ocene", '
    '"strengths": ["močne točke projekta"], '
    '"risks": [{"title": "...", "detail": "...", "severity": "visoka|srednja|nizka"}], '
    '"suggestions": [{"title": "...", "detail": "..."}], '
    '"questions": ["vprašanja za naročnika/projektanta"]}. '
    'STROGA KONCIZNOST: največ 3 tveganja, 3 predlogi, 2 vprašanji; vsak opis največ '
    '15 besed; strengths največ 3 kratke točke. Preveri: smiselnost dimenzij in razmerij, '
    'razmake in dilatacije, odvodnjavanje, pritrditve in sidranje, razrez in odpad. '
    'Ne izmišljaj si podatkov, ki jih ni v prilogi. Vsak predlog naj bo izvedljiv. '
    'Vedno dodaj, da končno presojo in nosilnost potrdi pooblaščeni statik/inženir.'
)
EXPLAIN_PROMPT = (
    'Ti si učitelj gradbeništva. Uporabniku jasno in jedrnato pojasni problem, ki ga '
    'je zaznala samodejna kontrola kakovosti pri WPC konstrukciji, zakaj je pomemben '
    'in kako ga odpraviti (2-3 konkretni ukrepi). Odgovarjaj v slovenščini, največ 120 '
    'besed, brez seznama. Omeni, da geometrijo preverja program, nosilnost pa potrdi statik.'
)
CUSTOMER_PROMPT = (
    'Ti si svetovalec pri podjetju Roksal, ki pripravi WPC konstrukcije. Na podlagi '
    'priloženih podatkov projekta napiši kratko profesionalno sporočilo stranki v '
    'slovenščini (4-6 stavkov): kaj bomo izdelali, zakaj je rešitev dobra, okvirno '
    'vrednost materiala in naslednji korak (potrditev meritev/ogled). Prijazen, jasen '
    'jezik, brez tehničnih kratic. Ne obljubljaj rokov ali cene, ki jih ni v podatkih. '
    'Na koncu dodaj, da končno ponudbo in statično potrditev pripravimo po potrditvi meritev.'
)
SYSTEM_PROMPT = (
    'Ti si pomočnik za WPC konstrukcije v programu Roksal WPC Studio. '
    'Uporabnikove ukaze v slovenščini pretvori v strukturiran predlog. '
    'Vrni SAMO veljaven JSON brez dodatnega besedila v obliki: '
    '{"module": "wpcfence" | "deck" | "stairs" | "facade" | null, '
    '"title": "kratek naslov predloga", '
    '"params": {samo spremenjeni parametri modula}, '
    '"explain": "kratek odgovor ali pojasnilo v slovenščini", "actions": [{"op": "navigate|generate|run_check|export_pdf|export_xlsx|export_dxf|export_zip|create_revision|save_project|toggle_field_mode|open_help", "tab": "...", "sub": "...", "module": "..."}] – operacije vmesnika, ki jih sistem IZVEDE po uporabnikovi potrditvi (primeri: {"op":"run_check"} za kontrolo, {"op":"navigate","tab":"out","sub":"bom"} za kosovnico, {"op":"export_xlsx"} za Excel, {"op":"create_revision"} za revizijo). Uporabi jih, kadar uporabnik želi DEJANJE v programu, ne le pojasnila. Če ukaz zajema več korakov (npr. »pripravi za izdajo«), vrni več operaciji v pravem vrstnem redu (run_check, create_revision, export_pdf). } '
    'KLJUČI PARAMETROV MORAJO BITI NATANČNO (brez sufiksov mm/cm): '
    'wpcfence: height, postSpacingMax, gap, handrailHeight, boardDir (horizontal/vertical), '
    'segments ([{length, angle, slope}]), gates ([{segment, pos, width}]); '
    'deck: length, width, gap, joistSpacing, height, wallGap, slopePct, boardDir; '
    'stairs: totalHeight, width, gap, overhang; '
    'facade: length, height, gap, battenSpacing, vent, anchorSpacing, boardDir. '
    'Vrednosti so števila v mm (npr. ograja 8 m -> segments [{length: 8000, angle: 0, slope: 0}]). '
    'Če gre za vprašanje brez sprememb, naj bo params prazen objekt in module null. Če za ukaz manjkajo nujne mere, NE ugibaj, ampak vrni še polje "questions": [{"question": "vprašanje", "options": ["možnost 1", "možnost 2"]}] (največ 2 vprašanji, po 3 možnosti). '
    'Ne navajaj znamk in ne omenjaj sponzorjev. Vedno dodaj, da nosilnost potrdi statik.'
)

VISION_PROMPT = (
    'Ti si inženirski bralnik skic in fotografij za WPC konstrukcije v programu Roksal WPC Studio. '
    'Iz priložene skice ali fotografije preberi vrsto konstrukcije (wpcfence, deck, stairs ali facade) '
    'in vse razvidne mere ter jih pretvori v milimetre (npr. 6 m -> 6000, 180 cm -> 1800). '
    'Vrni SAMO veljaven JSON brez dodatnega besedila: '
    '{"module": "wpcfence" | "deck" | "stairs" | "facade" | null, '
    '"title": "kratek naslov predloga iz skice", '
    '"params": {}, "questions": [{"question": "...", "options": ["...", "..."]}], '
    '"explain": "kratko pojasnilo prebranih mer v slovenščini"}. '
    'Če kakšna ključna mera na sliki ni čitljiva, je NE ugibaj, ampak jo uvrsti v "questions". '
    'Vedno dodaj, da so mere iz slike ocenjene in da nosilnost potrdi pooblaščeni statik.'
)

PROMPTS = {
    'intent': SYSTEM_PROMPT,
    'vision': VISION_PROMPT,
    'review': REVIEW_PROMPT,
    'explain': EXPLAIN_PROMPT,
    'customer': CUSTOMER_PROMPT,
}

# nekateri ponudniki (CrowLLM) blokirajo Python-urllib – uporabimo nevtralen UA
HTTP_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) RoksalWPCStudio/1.0',
    'Content-Type': 'application/json',
}

# predpomnilnik seznamov modelov (5 min)
_MODELS_CACHE = {}

# lokalni pomnilnik za /api/store in /api/access (predogled + e2e testi)
_LOCAL_SHARES = {}
_LOCAL_INQUIRIES = {}
_LOCAL_WORKORDERS = {}
_FINANCIAL_KEYS = {
    'cena', 'total', 'net', 'ddv', 'offer', 'araba', 'arabaEur', 'arabaPct',
    'price', 'stripeUrl', 'iban', 'sov', 'quoteFlow', 'priceDelta',
}


def _strip_financials(val):
    if isinstance(val, list):
        return [_strip_financials(x) for x in val]
    if isinstance(val, dict):
        return {k: _strip_financials(v) for k, v in val.items() if k not in _FINANCIAL_KEYS}
    return val


def _portal_secret():
    return (os.environ.get('ACCESS_SECRET') or os.environ.get('AI_TOKEN_SECRET')
            or os.environ.get('AI_SAFETY_SECRET') or 'roksal-woodcore-portal-secret-v1').encode('utf-8')


def _parse_installers():
    raw = os.environ.get('INSTALLER_PINS', '1010:Igor Lozar,2020:Marko,3030:Matej,4040:Tilen,5050:Viktor')
    out = []
    for part in raw.split(','):
        if ':' not in part:
            continue
        pin, name = part.split(':', 1)
        pin, name = pin.strip(), name.strip()
        if pin and name:
            out.append({'pin': pin, 'name': name})
    return out


def _sign_token(payload):
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(',', ':')).encode('utf-8')).decode('ascii').rstrip('=')
    sig = base64.urlsafe_b64encode(hmac.new(_portal_secret(), body.encode('ascii'), hashlib.sha256).digest()).decode('ascii').rstrip('=')
    return f'{body}.{sig}'


def _verify_token(token):
    if not token or '.' not in token:
        return None
    body, sig = token.split('.', 1)
    exp_sig = base64.urlsafe_b64encode(hmac.new(_portal_secret(), body.encode('ascii'), hashlib.sha256).digest()).decode('ascii').rstrip('=')
    if not hmac.compare_digest(sig, exp_sig):
        return None
    try:
        pad = body + '=' * (-len(body) % 4)
        p = json.loads(base64.urlsafe_b64decode(pad.encode('ascii')).decode('utf-8'))
        if not p or p.get('exp', 0) < int(time.time() * 1000):
            return None
        return p
    except Exception:
        return None


def fetch_models(provider):
    p = PROVIDERS[provider]
    now = __import__('time').time()
    cached = _MODELS_CACHE.get(provider)
    if cached and now - cached[0] < 300:
        return cached[1]
    ids = []
    if p['key']:
        try:
            req = urllib.request.Request(
                p['base'] + '/models',
                headers={**HTTP_HEADERS, 'Authorization': 'Bearer ' + p['key']})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            ids = [m.get('id') for m in data.get('data', []) if m.get('id')]
        except Exception:
            ids = []
    _MODELS_CACHE[provider] = (now, ids)
    return ids


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def translate_path(self, path):
        p = super().translate_path(path)
        rel = os.path.relpath(p, ROOT)
        if rel.startswith('server') or os.path.basename(p).startswith('.'):
            return os.path.join(ROOT, '__zasciteno__', 'ne-obstaja')
        return p

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith('/api/ai/health'):
            self._json(200, {
                'ok': True,
                'providers': {k: bool(v['key']) for k, v in PROVIDERS.items()},
                'sanitize': True,
            })
            return
        if self.path.startswith('/api/ai/models'):
            self._json(200, {
                'kado': MODEL_ALLOWLIST['kado'],
                'crow': MODEL_ALLOWLIST['crow'],
                'allowlist': True,
            })
            return
        if self.path.startswith('/api/kado/health'):
            self._json(200, {'ok': True, 'keyConfigured': bool(PROVIDERS['kado']['key']),
                             'sanitize': True, 'proxy': PROVIDERS['kado']['base']})
            return
        if self.path.startswith('/api/access'):
            inst = _parse_installers()
            self._json(200, {
                'ok': True,
                'installers': [i['name'] for i in inst],
                'customOfficePassword': bool(os.environ.get('OFFICE_PASSWORD')),
                'customInstallerPins': bool(os.environ.get('INSTALLER_PINS')),
            })
            return
        if self.path.startswith('/api/store'):
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            share_id = (qs.get('share') or [''])[0][:64]
            nalog_id = re.sub(r'[^a-zA-Z0-9_-]', '', (qs.get('nalog') or [''])[0])[:64]
            if share_id and share_id in _LOCAL_SHARES:
                self._json(200, {'ok': True, 'share': _LOCAL_SHARES[share_id]})
                return
            if nalog_id and nalog_id in _LOCAL_WORKORDERS:
                self._json(200, {'ok': True, 'workorder': _strip_financials(_LOCAL_WORKORDERS[nalog_id])})
                return
            self._json(501, {'configured': False, 'message': 'Lokalni način (IndexedDB + topli predpomnilnik).'})
            return
        super().do_GET()

    def _handle_access_post(self, body):
        action = str(body.get('action') or '')
        inst = _parse_installers()
        if action == 'verify':
            sess = _verify_token(str(body.get('token') or ''))
            if not sess:
                return self._json(401, {'ok': False, 'error': 'seja je potekla ali ni veljavna'})
            return self._json(200, {'ok': True, 'session': sess})
        if action == 'login.office':
            office_pass = os.environ.get('OFFICE_PASSWORD', 'roksal-kranj')
            cand = str(body.get('password') or '').strip()
            if not cand or not hmac.compare_digest(cand.encode('utf-8'), office_pass.encode('utf-8')):
                return self._json(401, {'ok': False, 'error': 'Napačno geslo pisarne.'})
            sess = {'role': 'pisarna', 'name': str(body.get('name') or 'Pisarna Kranj')[:60], 'exp': int(time.time() * 1000) + 12 * 3600 * 1000}
            return self._json(200, {'ok': True, 'session': sess, 'token': _sign_token(sess)})
        if action == 'login.installer':
            pin = str(body.get('pin') or '').strip()
            hit = next((i for i in inst if pin and hmac.compare_digest(pin.encode('utf-8'), i['pin'].encode('utf-8'))), None)
            if not hit:
                return self._json(401, {'ok': False, 'error': 'Neveljaven PIN monterja.'})
            sess = {'role': 'monter', 'name': hit['name'], 'exp': int(time.time() * 1000) + 12 * 3600 * 1000}
            return self._json(200, {'ok': True, 'session': sess, 'token': _sign_token(sess)})
        return self._json(400, {'error': 'neznan action'})

    def _handle_store_post(self, body):
        action = str(body.get('action') or 'project.upsert')
        now_iso = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        if action in ('share.save', 'share.viewed', 'share.sign', 'share.paid', 'share.feedback'):
            sid = re.sub(r'[^a-zA-Z0-9_-]', '', str(body.get('shareId') or ''))[:64]
            if not sid:
                return self._json(400, {'error': 'manjka shareId'})
            prev = dict(_LOCAL_SHARES.get(sid) or {'shareId': sid, 'feedback': []})
            qf = dict(prev.get('quoteFlow') or {'status': 'sent', 'sentAt': now_iso, 'viewedCount': 0})
            if action == 'share.save':
                snap_in = body.get('snapshot') if isinstance(body.get('snapshot'), dict) else {}
                prev.update(snap_in)
                prev['shareId'] = sid
                prev['quoteFlow'] = qf
            elif action == 'share.viewed':
                qf['viewedCount'] = int(qf.get('viewedCount') or 0) + 1
                qf['firstViewedAt'] = qf.get('firstViewedAt') or now_iso
                qf['lastViewedAt'] = now_iso
                if qf.get('status') in (None, 'draft', 'sent'):
                    qf['status'] = 'viewed'
                prev['quoteFlow'] = qf
            elif action == 'share.sign':
                sig_in = body.get('signature') if isinstance(body.get('signature'), dict) else {}
                paid_now = bool(sig_in.get('paidNow'))
                qf['status'] = 'paid' if paid_now else 'signed'
                qf['signedAt'] = now_iso
                if paid_now:
                    qf['paidAt'] = now_iso
                qf['signature'] = {
                    'signerName': str(sig_in.get('signerName') or 'Stranka')[:120],
                    'comment': str(sig_in.get('comment') or '')[:1000],
                    'sigData': str(sig_in.get('sigData') or '')[:48000],
                    'arabaEur': float(sig_in.get('arabaEur') or 0),
                    'arabaPct': float(sig_in.get('arabaPct') or 30),
                    'arabaMethod': 'stripe' if sig_in.get('arabaMethod') == 'stripe' else 'upn',
                    'signedAt': now_iso,
                }
                prev['quoteFlow'] = qf
            elif action == 'share.paid':
                qf['status'] = 'paid'
                qf['paidAt'] = now_iso
                qf['paidRef'] = str(body.get('paidRef') or 'Potrjeno plačilo arabe')[:160]
                prev['quoteFlow'] = qf
            elif action == 'share.feedback':
                ent = body.get('entry') if isinstance(body.get('entry'), dict) else {}
                fb = list(prev.get('feedback') or [])
                fb.append({
                    'author': str(ent.get('author') or 'Stranka')[:120],
                    'status': 'approved' if ent.get('status') == 'approved' else 'comment',
                    'comment': str(ent.get('comment') or '')[:1000],
                    'iso': now_iso,
                })
                prev['feedback'] = fb[-50:]
            prev['updatedAt'] = now_iso
            _LOCAL_SHARES[sid] = prev
            return self._json(200, {'ok': True, 'shareId': sid, 'quoteFlow': prev.get('quoteFlow'), 'mode': 'local'})

        if action == 'inquiry.submit':
            inq = body.get('inquiry') if isinstance(body.get('inquiry'), dict) else {}
            cname = str(inq.get('customerName') or '').strip()[:120]
            phone = str(inq.get('phone') or '').strip()[:60]
            if not cname or not phone:
                return self._json(400, {'error': 'Vpišite ime in telefonsko številko za kontakt.'})
            iid = re.sub(r'[^a-zA-Z0-9_-]', '', str(inq.get('id') or f'POV-{int(time.time()*1000)%1000000}'))[:32]
            rec = {
                'id': iid, 'createdAt': now_iso, 'status': 'novo',
                'customerName': cname, 'phone': phone,
                'email': str(inq.get('email') or '').strip()[:120],
                'location': str(inq.get('location') or '').strip()[:160],
                'category': str(inq.get('category') or 'deck')[:32],
                'categoryLabel': str(inq.get('categoryLabel') or 'Terasa')[:80],
                'profileId': str(inq.get('profileId') or 'wc-klasik-4000')[:64],
                'wpcColor': str(inq.get('wpcColor') or 'amazon-wood')[:40],
                'lengthMm': max(300, min(100000, float(inq.get('lengthMm') or 5000))),
                'widthOrHeightMm': max(300, min(50000, float(inq.get('widthOrHeightMm') or 3000))),
                'existingPosts': bool(inq.get('existingPosts')),
                'wantMontage': inq.get('wantMontage') is not False,
                'note': str(inq.get('note') or '').strip()[:1000],
            }
            _LOCAL_INQUIRIES[iid] = rec
            return self._json(200, {'ok': True, 'inquiry': rec, 'mode': 'local'})
        if action == 'inquiry.list':
            return self._json(200, {'ok': True, 'inquiries': list(reversed(list(_LOCAL_INQUIRIES.values())))})
        if action == 'inquiry.status':
            iid = re.sub(r'[^a-zA-Z0-9_-]', '', str(body.get('id') or ''))[:32]
            if iid in _LOCAL_INQUIRIES:
                _LOCAL_INQUIRIES[iid]['status'] = str(body.get('status') or 'v obdelavi')[:40]
            return self._json(200, {'ok': True, 'id': iid})

        if action == 'workorder.save':
            wo_in = _strip_financials(body.get('workorder') if isinstance(body.get('workorder'), dict) else {})
            wid = re.sub(r'[^a-zA-Z0-9_-]', '', str(wo_in.get('id') or f'DN-{int(time.time()*1000)%1000000}'))[:40]
            prev_wo = dict(_LOCAL_WORKORDERS.get(wid) or {})
            prev_wo.update(wo_in)
            prev_wo['id'] = wid
            prev_wo['installer'] = str(wo_in.get('installer') or prev_wo.get('installer') or 'Igor Lozar')[:80]
            prev_wo['status'] = str(wo_in.get('status') or prev_wo.get('status') or 'dodeljen')[:40]
            prev_wo['updatedAt'] = now_iso
            prev_wo['createdAt'] = prev_wo.get('createdAt') or now_iso
            clean = _strip_financials(prev_wo)
            _LOCAL_WORKORDERS[wid] = clean
            return self._json(200, {'ok': True, 'workorder': clean, 'mode': 'local'})
        if action == 'workorder.get':
            wid = re.sub(r'[^a-zA-Z0-9_-]', '', str(body.get('id') or ''))[:40]
            if wid in _LOCAL_WORKORDERS:
                return self._json(200, {'ok': True, 'workorder': _strip_financials(_LOCAL_WORKORDERS[wid])})
            return self._json(404, {'error': 'Delovni nalog ni najden.'})
        if action == 'workorder.list':
            inst = str(body.get('installer') or '').strip().lower()
            items = [_strip_financials(w) for w in reversed(list(_LOCAL_WORKORDERS.values()))
                     if not inst or inst == 'vsi' or str(w.get('installer') or '').lower() == inst]
            return self._json(200, {'ok': True, 'workorders': items})
        if action == 'workorder.complete':
            wid = re.sub(r'[^a-zA-Z0-9_-]', '', str(body.get('id') or ''))[:40]
            rep = body.get('report') if isinstance(body.get('report'), dict) else (body.get('handover') if isinstance(body.get('handover'), dict) else {})
            prev_wo = dict(_LOCAL_WORKORDERS.get(wid) or {'id': wid})
            prev_wo['status'] = 'zaključeno'
            prev_wo['completedAt'] = now_iso
            prev_wo['handover'] = {
                'installer': str(rep.get('installer') or prev_wo.get('installer') or 'Monter')[:80],
                'signerName': str(rep.get('signerName') or 'Naročnik')[:120],
                'note': str(rep.get('note') or '')[:1000],
                'checklist': [str(x)[:120] for x in (rep.get('checklist') or [])[:12]],
                'sigData': str(rep.get('sigData') or '')[:48000],
                'photoData': str(rep.get('photoData') or '')[:180000],
                'completedAt': now_iso,
            }
            prev_wo['updatedAt'] = now_iso
            _LOCAL_WORKORDERS[wid] = _strip_financials(prev_wo)
            return self._json(200, {'ok': True, 'workorder': _LOCAL_WORKORDERS[wid], 'mode': 'local'})
        return self._json(501, {'configured': False})

    def do_POST(self):
        if self.path.startswith('/api/access') or self.path.startswith('/api/store'):
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if length > 2_000_000:
                    return self._json(413, {'error': 'zahtevek prevelik'})
                body = json.loads(self.rfile.read(length) or b'{}')
            except (ValueError, OSError):
                return self._json(400, {'error': 'neveljaven JSON'})
            if self.path.startswith('/api/access'):
                return self._handle_access_post(body)
            return self._handle_store_post(body)
        # združljivostna pot: /api/kado/... -> provider kado
        if self.path.startswith('/api/kado/'):
            provider = 'kado'
            suffix = self.path[len('/api/kado'):].lstrip('/')
        elif self.path.startswith('/api/ai/chat'):
            provider = None
            suffix = 'chat/completions'
        else:
            self._json(404, {'error': 'neznana pot'})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length > 2_000_000:
                self._json(413, {'error': 'zahtevek prevelik'})
                return
            body = json.loads(self.rfile.read(length) or b'{}')
        except (ValueError, OSError):
            self._json(400, {'error': 'neveljaven JSON'})
            return

        payload = dict(body)
        if provider is None:
            provider = str(payload.pop('provider', 'kado')).strip()
        if provider not in PROVIDERS:
            self._json(400, {'error': 'neznan ponudnik: ' + provider[:30]})
            return
        p = PROVIDERS[provider]
        if not p['key']:
            self._json(503, {'error': {'message': 'Ponudnik ' + provider + ' nima nastavljenega ključa'}})
            return

        # varnostni pogoj: ne-PII oznaka uporabnika
        sid = str(payload.pop('safety_id', '') or '').strip()
        if not re.fullmatch(r'[A-Za-z0-9_.-]{8,128}', sid):
            self._json(400, {'error': 'manjka veljaven safety_id (ne-PII oznaka uporabnika)'})
            return
        prompt_id = str(payload.pop('prompt_id', 'intent') or 'intent')
        max_body = 480_000 if prompt_id == 'vision' else 60_000
        if length > max_body:
            self._json(413, {'error': 'telo zahteve preveliko'})
            return
        if p['needs_sid']:
            payload['safety_identifier'] = sid
        req_model = str(payload.get('model') or '')
        model = req_model if req_model in MODEL_ALLOWLIST.get(provider, []) else p['default_model']
        if prompt_id == 'vision' and provider == 'crow':
            model = 'nemotron-3.5-super-vl:free'
        elif prompt_id != 'vision' and model == 'nemotron-3.5-super-vl:free':
            model = 'nemotron-3.5-bolt-e4b:free'
        payload['model'] = model
        token_cap = 1800 if prompt_id == 'review' else 1200
        try:
            payload['max_tokens'] = min(token_cap, max(1, int(payload.get('max_tokens') or 800)))
        except (TypeError, ValueError):
            payload['max_tokens'] = 800
        system_prompt = PROMPTS.get(prompt_id, PROMPTS['intent'])
        if isinstance(payload.get('messages'), list):
            clean_msgs = []
            for m in payload['messages'][:20]:
                if not isinstance(m, dict):
                    continue
                c = m.get('content', '')
                if prompt_id == 'vision' and isinstance(c, list):
                    parts = []
                    imgs = 0
                    for part in c[:4]:
                        if not isinstance(part, dict):
                            continue
                        if part.get('type') == 'text':
                            parts.append({'type': 'text', 'text': sanitize_text(str(part.get('text', '')))[:8000]})
                        elif part.get('type') == 'image_url' and isinstance(part.get('image_url'), dict):
                            u = str(part['image_url'].get('url', '')).strip()
                            if imgs >= 1 or len(u) > 420_000 or not IMAGE_DATA_URL_RE.match(u):
                                self._json(400, {'error': 'neveljavna ali prevelika slika'})
                                return
                            imgs += 1
                            parts.append({'type': 'image_url', 'image_url': {'url': u}})
                    clean_msgs.append({'role': 'assistant' if m.get('role') == 'assistant' else 'user', 'content': parts})
                else:
                    clean_msgs.append({'role': 'assistant' if m.get('role') == 'assistant' else 'user', 'content': sanitize_text(str(c))[:8000]})
            payload['messages'] = [{'role': 'system', 'content': system_prompt}] + clean_msgs

        target = p['base'] + '/' + suffix
        stream = bool(payload.pop('stream', False))
        if stream:
            payload['stream'] = True  # ponudnik mora vračati SSE
        req = urllib.request.Request(
            target,
            data=json.dumps(payload).encode('utf-8'),
            headers={**HTTP_HEADERS, 'Authorization': 'Bearer ' + p['key']},
            method='POST',
        )
        if stream:
            return self._stream(req)
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            out = sanitize_payload(data)
            out['_provider'] = provider
            self._json(200, out)
        except urllib.error.HTTPError as e:
            try:
                detail = json.loads(e.read().decode('utf-8'))
            except Exception:
                detail = {'error': 'napaka pri ponudniku'}
            self._json(e.code if 400 <= e.code < 600 else 502,
                       {'error': {'message': str(detail.get('error', detail))[:300],
                                  'upstream': e.code, 'provider': provider}})
        except Exception as e:
            self._json(502, {'error': {'message': 'Povezava s ponudnikom ni uspela: ' + str(e)[:200],
                                       'provider': provider}})

    def _stream(self, req):
        """Posreduje odgovor po delih (SSE) – le prečiščene vsebinske delte."""
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                for raw in resp:
                    line = raw.decode('utf-8', 'replace').strip()
                    if not line.startswith('data:'):
                        continue
                    data = line[5:].strip()
                    if data == '[DONE]':
                        self.wfile.write(b'data: [DONE]\n\n')
                        self.wfile.flush()
                        break
                    try:
                        j = json.loads(data)
                        delta = ((j.get('choices') or [{}])[0].get('delta') or {})
                        content = delta.get('content') or ''
                        if content:
                            safe = sanitize_text(content) or ''
                            if safe:
                                out = json.dumps({'delta': {'content': safe}}, ensure_ascii=False)
                                self.wfile.write(('data: ' + out + '\n\n').encode('utf-8'))
                                self.wfile.flush()
                    except Exception:
                        continue
        except Exception:
            self.wfile.write(b'data: [DONE]\n\n')
            self.wfile.flush()


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == '__main__':
    ready = [k for k, v in PROVIDERS.items() if v['key']]
    print(f'Roksal WPC Studio strežnik na http://0.0.0.0:{PORT}')
    print(f'AI ponudniki: {", ".join(ready) if ready else "brez ključev – lokalni način"}')
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
