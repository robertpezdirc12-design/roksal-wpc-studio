#!/usr/bin/env python3
"""Eno-ukazna objava Roksal WPC Studio na Vercel (nov deployment v obstoječi projekt).

Uporaba:
    export VERCEL_TOKEN=vcp_...      # osebni dostopni žeton Vercel
    export KADO_API_KEY=...          # izbirno: AI ključi se nastavijo kot okoljske spremenljivke
    export CROW_API_KEY=...          # izbirno
    python3 deploy/vercel-deploy.py

Varnost: žeton in ključi so izključno v okoljskih spremenljivkah in se ne
zapišejo v nobeno datoteko. Skripta objavi v projekt »roksal-wpc-studio«
(ta mora obstajati) in ne posega v noben drug projekt.
"""
import base64
import json
import os
import sys
import time
import urllib.request
import urllib.error

API = 'https://api.vercel.com'
PROJECT = 'roksal-wpc-studio'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def call(method, path, token, body=None):
    req = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
        method=method)
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.loads(resp.read().decode())


def collect_files():
    import subprocess, shutil
    if shutil.which('npm'):
        subprocess.run(['npm', 'run', 'build'], cwd=ROOT, check=True)
    files = []

    def add(rel):
        with open(os.path.join(ROOT, rel), 'rb') as f:
            files.append({'file': rel.replace(os.sep, '/'),
                          'data': base64.b64encode(f.read()).decode(),
                          'encoding': 'base64'})

    add('index.html')
    add('README.md')
    add('manifest.webmanifest')
    add('sw.js')
    add('vercel.json')
    add('robots.txt')
    add('sitemap.xml')
    add('LICENSE')
    add('css/app.css')
    add('package.json')
    if os.path.isfile(os.path.join(ROOT, 'package-lock.json')):
        add('package-lock.json')
    for root, _, names in os.walk(os.path.join(ROOT, 'js')):
        for name in sorted(names):
            if name.endswith('.js') or name.endswith('.cjs'):
                add(os.path.relpath(os.path.join(root, name), ROOT))
    for icon in ('docs/icons/icon-192.png', 'docs/icons/icon-512.png', 'docs/postgres-schema.sql'):
        if os.path.isfile(os.path.join(ROOT, icon)):
            add(icon)
    photos_dir = os.path.join(ROOT, 'docs', 'photos')
    if os.path.isdir(photos_dir):
        for name in sorted(os.listdir(photos_dir)):
            if name.endswith(('.webp', '.jpg', '.jpeg', '.png')):
                add(os.path.join('docs', 'photos', name))
    for root, _, names in os.walk(os.path.join(ROOT, 'api')):
        for n in sorted(names):
            if n.endswith('.js') or n == 'package.json':
                add(os.path.relpath(os.path.join(root, n), ROOT))
    return files


def main():
    token = os.environ.get('VERCEL_TOKEN', '').strip()
    if not token:
        sys.exit('Manjka VERCEL_TOKEN (okoljska spremenljivka).')

    team_q = ''
    try:
        u = call('GET', '/v2/user', token).get('user') or {}
        def_team = os.environ.get('VERCEL_TEAM_ID', '').strip() or (u.get('defaultTeamId') or '')
        if def_team:
            team_q = f'?teamId={def_team}'
    except Exception:
        pass

    print('Zbiram datoteke …')
    files = collect_files()
    print(f'  {len(files)} datotek')

    with open(os.path.join(ROOT, 'vercel.json'), encoding='utf-8') as vf:
        vcfg = json.load(vf)
    project_settings = {
        'framework': None,
        'installCommand': vcfg.get('installCommand'),
        'buildCommand': vcfg.get('buildCommand'),
        'outputDirectory': vcfg.get('outputDirectory', 'public'),
    }

    print('Objavljam deployment …')
    try:
        d = call('POST', f'/v13/deployments{team_q}', token, {
            'name': PROJECT,
            'files': files,
            'projectSettings': project_settings,
            'target': 'production',
        })
    except urllib.error.HTTPError as e:
        detail = e.read().decode()[:400]
        if e.code == 402:
            try:
                import datetime
                reset = json.loads(detail)['error']['limit']['reset'] / 1000
                when = datetime.datetime.fromtimestamp(reset).strftime('%d.%m.%Y ob %H:%M')
                sys.exit(f'Dnevna kvota objav je porabljena (100/dan). Naslednja objava možna {when}.')
            except Exception:
                pass
        sys.exit(f'Objava ni uspela ({e.code}): {detail}')

    print(f'  deployment: {d.get("id")}  stanje: {d.get("readyState")}')
    dep_id = d['id']

    for _ in range(60):
        st = call('GET', f'/v13/deployments/{dep_id}{team_q}', token).get('readyState')
        if st in ('READY', 'ERROR', 'CANCELED'):
            break
        time.sleep(3)
    print(f'  končno stanje: {st}')
    if st != 'READY':
        info = call('GET', f'/v13/deployments/{dep_id}{team_q}', token)
        err = info.get('errorMessage') or info.get('errorCode') or ''
        sys.exit('Deployment ni pripravljen' + (f': {err}' if err else ' – preverite dnevnike v nadzorni plošči Vercel.'))

    # okoljske spremenljivke (AI ključi) – samo na tem projektu
    project_id = d.get('project', {}).get('id') or call('GET', f'/v9/projects/{PROJECT}{team_q}', token)['id']
    for key in ('KADO_API_KEY', 'CROW_API_KEY'):
        val = os.environ.get(key, '').strip()
        if not val:
            print(f'  {key}: ni nastavljen – AI za ta vir bo onemogočen')
            continue
        try:
            env_sep = '&' if team_q else '?'
            call('POST', f'/v10/projects/{project_id}/env{team_q}{env_sep}projectId={project_id}', token, {
                'key': key, 'value': val, 'type': 'encrypted',
                'target': ['production', 'preview', 'development'],
            })
            print(f'  {key}: nastavljen')
        except urllib.error.HTTPError as e:
            print(f'  {key}: napaka {e.code} (morda že obstaja – preverite v nadzorni plošči)')

    url = d.get('url') or f'{PROJECT}.vercel.app'
    print(f'\nPripravljeno: https://{url}')
    print('Preverite: /api/ai/health (stanje AI ponudnikov).')


if __name__ == '__main__':
    main()
