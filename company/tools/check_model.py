#!/usr/bin/env python3
"""Recalculates a model with LibreOffice (headless) and checks it: no formula errors, every check TRUE.

    python3 company/tools/check_model.py <model.xlsx>

Prints the Summary sheet's computed outputs. Exit code 1 if any check fails or any cell holds an error.
"""
import os
import shutil
import subprocess
import sys
import tempfile
from openpyxl import load_workbook

src = sys.argv[1]
tmp = tempfile.mkdtemp()
subprocess.run(['soffice', '--headless', '--calc', '--convert-to', 'xlsx', '--outdir', tmp, os.path.abspath(src)],
               check=True, capture_output=True, timeout=180)
calc = os.path.join(tmp, os.path.basename(src))
wb = load_workbook(calc, data_only=True)
errors = [f'{ws.title}!{c.coordinate}={c.value}' for ws in wb for row in ws.iter_rows() for c in row
          if isinstance(c.value, str) and c.value.startswith('#')]
su = wb['Summary']
print(f"{'Output':60} {'Conservative':>14} {'Base':>14} {'Optimistic':>14}")
for r in su.iter_rows(min_row=2, values_only=True):
    fmt = lambda v: f'{v:14,.2f}' if isinstance(v, (int, float)) else f'{str(v):>14}'
    print(f'{r[0][:60]:60} {fmt(r[1])} {fmt(r[2])} {fmt(r[3])}')
checks = [(r[0], r[1]) for r in wb['Checks'].iter_rows(min_row=2, values_only=True)]
failed = [c for c in checks if c[1] is not True]
print(f'\nChecks: {len(checks) - len(failed)}/{len(checks)} pass. Formula errors: {len(errors)}')
for c in failed:
    print('  FAIL:', c[0], c[1])
for e in errors[:20]:
    print('  ERROR:', e)
shutil.rmtree(tmp)
sys.exit(1 if failed or errors else 0)
