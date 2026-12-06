#!/usr/bin/env python3
"""Zagonski ovoj za Roksal WPC Studio (združljivost z `python3 server.py`).

Vsa strežniška in varnostna logika živi v enem samem viru resnice (`api/*.js` prek `server.cjs`),
zato ni nikakršnega podvajanja ali razhajanja med razvojnim strežnikom in Vercel produkcijo.
"""
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))


def main():
    node_bin = shutil.which('node')
    if not node_bin:
        sys.exit('Napaka: za zagon poenotenega strežnika api/*.js je potreben Node.js (node).')
    os.chdir(ROOT)
    os.execv(node_bin, [node_bin, os.path.join(ROOT, 'server.cjs')] + sys.argv[1:])


if __name__ == '__main__':
    main()
