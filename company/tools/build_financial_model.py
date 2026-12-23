#!/usr/bin/env python3
"""Builds an editable, formula-driven financial model (xlsx) with three scenarios.

    python3 company/tools/build_financial_model.py <inputs.json> <output.xlsx>

Every input sits on the Assumptions sheet (blue text, one column per scenario, each with its source and kind).
Every other number is an Excel formula that refers back to it, so the Founder can change an input and the whole model
updates. Sheets: Cover, Assumptions, one monthly sheet per scenario (12 months), Annual (3 to 5 years per scenario),
Summary (the scenarios side by side) and Checks.

The model has no figures of its own: everything comes from the inputs file. Inputs with "kind": "placeholder" are
highlighted yellow and listed on the Cover as needing Founder confirmation.
"""
import json
import sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter as col
from openpyxl.worksheet.datavalidation import DataValidation

SCEN = ['Conservative', 'Base', 'Optimistic']
BLUE = Font(color='0000FF')
BOLD = Font(bold=True)
HEAD = PatternFill('solid', fgColor='DDEBF7')
YELLOW = PatternFill('solid', fgColor='FFF2CC')
GBP = '£#,##0;[Red]-£#,##0'
GBP2 = '£#,##0.00;[Red]-£#,##0.00'
PCT = '0.0%'
NUM = '#,##0'
THIN = Border(bottom=Side(style='thin', color='999999'))

# Every input the model uses. key: (label, unit, number format)
INPUTS = [
    ('opening_cash', 'Opening cash', 'GBP', GBP),
    ('new_customers_m1', 'New customers in month 1', 'customers', NUM),
    ('new_customer_growth', 'Monthly growth in new customers (months 2 to 12)', '% a month', PCT),
    ('monthly_churn', 'Monthly customer churn', '% of customers', PCT),
    ('units_per_customer', 'Billable units per customer', 'units', '0.0'),
    ('price_basic', 'Price, standard plan, per unit per month', 'GBP', GBP2),
    ('price_premium', 'Price, premium plan, per unit per month', 'GBP', GBP2),
    ('premium_mix', 'Share of units on the premium plan', '%', PCT),
    ('payments_per_unit', 'Payments processed per premium unit per month (value)', 'GBP', GBP),
    ('fee_covered_rate', 'Processing fee the company covers on premium units', '% of value', '0.00%'),
    ('cost_per_unit', 'Direct cost per unit per month (hosting, support)', 'GBP', GBP2),
    ('fixed_costs', 'Fixed costs per month (people, tools, office)', 'GBP', GBP),
    ('marketing_spend', 'Marketing spend per month', 'GBP', GBP),
    ('vat_registered', 'Prices exclude VAT (1 = yes, model is net of VAT)', 'flag', '0'),
    ('opening_customers', 'Paying customers already on day 1', 'customers', NUM),
    ('launch_month', 'Launch month: first month that earns revenue (1 to 12)', 'month', '0'),
    ('annual_new_growth', 'Years 2+: growth in new customers per year', '% a year', PCT),
    ('annual_price_increase', 'Years 2+: price increase per year', '% a year', PCT),
    ('annual_cost_inflation', 'Years 2+: fixed and marketing cost growth per year', '% a year', PCT),
]


# Inputs that older inputs files may leave out.
OPTIONAL = {
    'opening_customers': {'values': [0, 0, 0], 'kind': 'assumption', 'source': 'Default: no customers on day 1'},
    'launch_month': {'values': [1, 1, 1], 'kind': 'assumption', 'source': 'Default: earning from month 1'},
}
# Month-by-month schedules (12 values, or three lists of 12, one per scenario) on the Schedules sheet.
SCHEDULES = [('one_off_costs', 'One-off costs (build, equipment, set-up)'), ('extra_marketing', 'Extra marketing on top of the monthly input'),
             ('funding_in', 'Money coming in (Founder top-up, investment, loan)')]


def build(inp, out):
    years = int(inp.get('years', 5))
    if not 3 <= years <= 5:
        raise SystemExit('years must be 3, 4 or 5')
    start = inp.get('start_month', '2027-01')
    wb = Workbook()

    # ---------- Assumptions ----------
    a = wb.active
    a.title = 'Assumptions'
    a.append(['Input', 'Unit'] + SCEN + ['Kind', 'Source'])
    for c in a[1]:
        c.font = BOLD
        c.fill = HEAD
    ref = {}  # key -> row
    placeholders = []
    for i, (key, label, unit, fmt) in enumerate(INPUTS, start=2):
        spec = inp['inputs'].get(key) or OPTIONAL.get(key)
        if spec is None:
            raise SystemExit(f'Missing input "{key}" ({label})')
        vals = spec['values']
        if len(vals) != 3:
            raise SystemExit(f'Input "{key}" needs three values (conservative, base, optimistic)')
        a.cell(i, 1, label)
        a.cell(i, 2, unit)
        for j, v in enumerate(vals):
            c = a.cell(i, 3 + j, v)
            c.font = BLUE
            c.number_format = fmt
            if spec.get('kind') == 'placeholder':
                c.fill = YELLOW
        a.cell(i, 6, spec.get('kind', 'assumption'))
        a.cell(i, 7, spec.get('source', ''))
        if spec.get('kind') == 'placeholder':
            placeholders.append(label)
        ref[key] = i
    dv = DataValidation(type='list', formula1='"actual,forecast,estimate,assumption,benchmark,placeholder"', allow_blank=False)
    a.add_data_validation(dv)
    dv.add(f'F2:F{len(INPUTS) + 1}')
    for w, c in zip([58, 16, 15, 15, 15, 13, 70], 'ABCDEFG'):
        a.column_dimensions[c].width = w
    a.freeze_panes = 'C2'

    def A(key, s):  # absolute reference to an input for scenario s (0..2)
        return f"Assumptions!${col(3 + s)}${ref[key]}"

    # ---------- Schedules ----------
    sc = wb.create_sheet('Schedules')
    sc.cell(1, 1, 'Month-by-month inputs (blue). Leave 0 where nothing happens. Source and kind in column N.').font = BOLD
    srow = {}  # (key, scenario) -> row
    r = 3
    sched_in = inp.get('schedules', {})
    for key, label in SCHEDULES:
        spec = sched_in.get(key, {})
        vals = spec.get('values', [0] * 12)
        per = vals if vals and isinstance(vals[0], list) else [vals] * 3
        if len(per) != 3 or any(len(v) != 12 for v in per):
            raise SystemExit(f'Schedule "{key}" needs 12 monthly values, or three lists of 12 (one per scenario)')
        for s_ in range(3):
            sc.cell(r, 1, f'{label}: {SCEN[s_]}')
            for k in range(12):
                c = sc.cell(r, 2 + k, per[s_][k])
                c.font = BLUE
                c.number_format = GBP
                if spec.get('kind') == 'placeholder':
                    c.fill = YELLOW
            sc.cell(r, 14, f"{spec.get('kind', 'assumption')}: {spec.get('source', 'none')}")
            srow[(key, s_)] = r
            if spec.get('kind') == 'placeholder' and s_ == 0:
                placeholders.append(f'Schedule: {label}')
            r += 1
        r += 1
    sc.column_dimensions['A'].width = 58
    sc.column_dimensions['N'].width = 60

    def SC(key, s, k):  # schedule value for scenario s, month k (0..11)
        return f"Schedules!${col(2 + k)}${srow[(key, s)]}"

    # ---------- Monthly sheets ----------
    y0, m0 = map(int, start.split('-'))
    months = [f'{y0 + (m0 - 1 + k) // 12}-{(m0 - 1 + k) % 12 + 1:02d}' for k in range(12)]
    ROWS = ['New customers', 'Churned customers', 'Customers (end of month)', 'Billable units', 'Average price per unit',
            'Revenue', 'Direct costs', 'Processing fees covered', 'Gross profit', 'Gross margin', 'Fixed costs',
            'Marketing', 'Operating profit / (loss)', 'One-off costs', 'Funding in', 'Cash (end of month)', 'Customer acquisition cost (CAC)']
    R = {name: i + 2 for i, name in enumerate(ROWS)}  # row numbers
    for s, name in enumerate(SCEN):
        m = wb.create_sheet(f'Monthly {name}')
        m.cell(1, 1, f'{name} scenario: monthly (forecast)').font = BOLD
        for k, mon in enumerate(months):
            c = m.cell(1, 2 + k, mon)
            c.font = BOLD
            c.fill = HEAD
        m.cell(1, 14, 'Year 1 total').font = BOLD
        m.cell(1, 14).fill = HEAD
        for name_r, r in R.items():
            m.cell(r, 1, name_r)
        for k in range(12):
            C, P = col(2 + k), col(1 + k)  # this month, previous month
            f = {}
            live = f"({k + 1}>={A('launch_month', s)})"  # TRUE from the launch month on
            f['New customers'] = f"=IF({live},{A('new_customers_m1', s)}*(1+{A('new_customer_growth', s)})^({k + 1}-{A('launch_month', s)}),0)"
            f['Churned customers'] = '=0' if k == 0 else f"={P}{R['Customers (end of month)']}*{A('monthly_churn', s)}"
            prev = A('opening_customers', s) if k == 0 else f"{P}{R['Customers (end of month)']}"
            f['Customers (end of month)'] = f"={prev}+{C}{R['New customers']}-{C}{R['Churned customers']}"
            f['Billable units'] = f"={C}{R['Customers (end of month)']}*{A('units_per_customer', s)}"
            f['Average price per unit'] = f"={A('price_basic', s)}*(1-{A('premium_mix', s)})+{A('price_premium', s)}*{A('premium_mix', s)}"
            f['Revenue'] = f"=IF({live},{C}{R['Billable units']}*{C}{R['Average price per unit']},0)"
            f['Direct costs'] = f"=IF({live},{C}{R['Billable units']}*{A('cost_per_unit', s)},0)"
            f['Processing fees covered'] = f"=IF({live},{C}{R['Billable units']}*{A('premium_mix', s)}*{A('payments_per_unit', s)}*{A('fee_covered_rate', s)},0)"
            f['Gross profit'] = f"={C}{R['Revenue']}-{C}{R['Direct costs']}-{C}{R['Processing fees covered']}"
            f['Gross margin'] = f"=IF({C}{R['Revenue']}=0,0,{C}{R['Gross profit']}/{C}{R['Revenue']})"
            f['Fixed costs'] = f"={A('fixed_costs', s)}"
            f['Marketing'] = f"={A('marketing_spend', s)}+{SC('extra_marketing', s, k)}"
            f['One-off costs'] = f"={SC('one_off_costs', s, k)}"
            f['Funding in'] = f"={SC('funding_in', s, k)}"
            f['Operating profit / (loss)'] = f"={C}{R['Gross profit']}-{C}{R['Fixed costs']}-{C}{R['Marketing']}"
            prevcash = A('opening_cash', s) if k == 0 else f"{P}{R['Cash (end of month)']}"
            f['Cash (end of month)'] = f"={prevcash}+{C}{R['Operating profit / (loss)']}-{C}{R['One-off costs']}+{C}{R['Funding in']}"
            f['Customer acquisition cost (CAC)'] = f"=IF({C}{R['New customers']}=0,0,{C}{R['Marketing']}/{C}{R['New customers']})"
            for name_r, formula in f.items():
                m.cell(R[name_r], 2 + k, formula)
        # Year totals
        for name_r in ['New customers', 'Churned customers', 'Revenue', 'Direct costs', 'Processing fees covered', 'Gross profit',
                       'Fixed costs', 'Marketing', 'Operating profit / (loss)', 'One-off costs', 'Funding in']:
            m.cell(R[name_r], 14, f"=SUM(B{R[name_r]}:M{R[name_r]})")
        for name_r in ['Customers (end of month)', 'Billable units', 'Cash (end of month)']:
            m.cell(R[name_r], 14, f"=M{R[name_r]}")
        m.cell(R['Gross margin'], 14, f"=IF(N{R['Revenue']}=0,0,N{R['Gross profit']}/N{R['Revenue']})")
        m.cell(R['Customer acquisition cost (CAC)'], 14, f"=IF(N{R['New customers']}=0,0,N{R['Marketing']}/N{R['New customers']})")
        m.cell(R['Average price per unit'], 14, f"=M{R['Average price per unit']}")
        for r in range(2, len(ROWS) + 2):
            fmt = NUM if r in (R['New customers'], R['Churned customers'], R['Customers (end of month)'], R['Billable units']) else PCT if r == R['Gross margin'] else GBP
            for k in range(13):
                m.cell(r, 2 + k).number_format = fmt
        for r in (R['Gross profit'], R['Operating profit / (loss)'], R['Cash (end of month)']):
            for k in range(14):
                m.cell(r, 1 + k).font = BOLD
                m.cell(r, 1 + k).border = THIN
        m.column_dimensions['A'].width = 34
        for k in range(13):
            m.column_dimensions[col(2 + k)].width = 12
        m.freeze_panes = 'B2'

    # ---------- Annual ----------
    an = wb.create_sheet('Annual')
    an.cell(1, 1, f'Annual projection, {years} years (forecast). Year 1 is the sum of the monthly sheet; later years apply the annual growth inputs.').font = BOLD
    AROWS = ['New customers', 'Customers (end of year)', 'Average units in year', 'Average price per unit', 'Revenue', 'Direct costs',
             'Processing fees covered', 'Gross profit', 'Fixed costs', 'Marketing', 'Operating profit / (loss)', 'Cash (end of year)']
    block = len(AROWS) + 3
    ann = {}  # (scenario, row name) -> row
    for s, name in enumerate(SCEN):
        top = 3 + s * block
        an.cell(top, 1, f'{name} scenario').font = BOLD
        for y in range(years):
            c = an.cell(top, 2 + y, f'Year {y + 1}')
            c.font = BOLD
            c.fill = HEAD
        ms = f"'Monthly {name}'"
        for i, rn in enumerate(AROWS):
            r = top + 1 + i
            ann[(s, rn)] = r
            an.cell(r, 1, rn)
        for y in range(years):
            C, P = col(2 + y), col(1 + y)
            def row(rn):
                return ann[(s, rn)]
            if y == 0:
                f = {
                    'New customers': f"={ms}!N{R['New customers']}",
                    'Customers (end of year)': f"={ms}!N{R['Customers (end of month)']}",
                    'Average units in year': f"=AVERAGE({ms}!B{R['Billable units']}:M{R['Billable units']})",
                    'Average price per unit': f"={ms}!N{R['Average price per unit']}",
                    'Revenue': f"={ms}!N{R['Revenue']}",
                    'Direct costs': f"={ms}!N{R['Direct costs']}",
                    'Processing fees covered': f"={ms}!N{R['Processing fees covered']}",
                    'Fixed costs': f"={ms}!N{R['Fixed costs']}",
                    'Marketing': f"={ms}!N{R['Marketing']}",
                }
            else:
                annual_churn = f"(1-(1-{A('monthly_churn', s)})^12)"
                f = {
                    'New customers': f"={P}{row('New customers')}*(1+{A('annual_new_growth', s)})",
                    'Customers (end of year)': f"={P}{row('Customers (end of year)')}*(1-{annual_churn})+{C}{row('New customers')}*(1-{annual_churn}/2)",
                    'Average units in year': f"=({P}{row('Customers (end of year)')}+{C}{row('Customers (end of year)')})/2*{A('units_per_customer', s)}",
                    'Average price per unit': f"={P}{row('Average price per unit')}*(1+{A('annual_price_increase', s)})",
                    'Revenue': f"={C}{row('Average units in year')}*{C}{row('Average price per unit')}*12",
                    'Direct costs': f"={C}{row('Average units in year')}*{A('cost_per_unit', s)}*12*(1+{A('annual_cost_inflation', s)})^{y}",
                    'Processing fees covered': f"={C}{row('Average units in year')}*{A('premium_mix', s)}*{A('payments_per_unit', s)}*{A('fee_covered_rate', s)}*12",
                    'Fixed costs': f"={P}{row('Fixed costs')}*(1+{A('annual_cost_inflation', s)})",
                    'Marketing': f"={A('marketing_spend', s)}*12*(1+{A('annual_cost_inflation', s)})^{y}",  # year-1 extra marketing doesn't repeat
                }
            f['Gross profit'] = f"={C}{row('Revenue')}-{C}{row('Direct costs')}-{C}{row('Processing fees covered')}"
            f['Operating profit / (loss)'] = f"={C}{row('Gross profit')}-{C}{row('Fixed costs')}-{C}{row('Marketing')}"
            f['Cash (end of year)'] = (f"={ms}!N{R['Cash (end of month)']}" if y == 0 else f"={P}{row('Cash (end of year)')}+{C}{row('Operating profit / (loss)')}")
            for rn, formula in f.items():
                c = an.cell(row(rn), 2 + y, formula)
                c.number_format = NUM if rn in ('New customers', 'Customers (end of year)', 'Average units in year') else GBP
    an.column_dimensions['A'].width = 34
    for y in range(years):
        an.column_dimensions[col(2 + y)].width = 14

    # ---------- Summary ----------
    su = wb.create_sheet('Summary', 1)
    su.append(['Key outputs (all forecasts, computed from the Assumptions sheet)'] + SCEN)
    for c in su[1]:
        c.font = BOLD
        c.fill = HEAD
    lines = []
    for s, name in enumerate(SCEN):
        ms = f"'Monthly {name}'"
        lines.append({
            'Year 1 revenue': (f"={ms}!N{R['Revenue']}", GBP),
            'Year 1 operating profit / (loss)': (f"={ms}!N{R['Operating profit / (loss)']}", GBP),
            'Customers at end of year 1': (f"={ms}!N{R['Customers (end of month)']}", NUM),
            'Monthly recurring revenue, month 12': (f"={ms}!M{R['Revenue']}", GBP),
            'Gross margin, year 1': (f"={ms}!N{R['Gross margin']}", PCT),
            'Lowest cash balance in year 1': (f"=MIN({ms}!B{R['Cash (end of month)']}:M{R['Cash (end of month)']})", GBP),
            'Cash at end of year 1': (f"={ms}!M{R['Cash (end of month)']}", GBP),
            'First month cash is below zero (0 = never in year 1)':
                (f"=IFERROR(MATCH(TRUE,INDEX({ms}!B{R['Cash (end of month)']}:M{R['Cash (end of month)']}<0,0),0),0)", '0'),
            'One-off costs, year 1': (f"={ms}!N{R['One-off costs']}", GBP),
            'Funding in, year 1': (f"={ms}!N{R['Funding in']}", GBP),
            'First month with an operating profit (0 = not in year 1)':
                (f"=IFERROR(MATCH(TRUE,INDEX({ms}!B{R['Operating profit / (loss)']}:M{R['Operating profit / (loss)']}>=0,0),0),0)", '0'),
            'Runway at month-12 burn, months (blank = not burning; 0 = cash already used up)':
                (f"=IF({ms}!M{R['Operating profit / (loss)']}>=0,\"\",MAX(0,{ms}!M{R['Cash (end of month)']})/-{ms}!M{R['Operating profit / (loss)']})", '0.0'),
            'Customer acquisition cost (year 1 average)': (f"={ms}!N{R['Customer acquisition cost (CAC)']}", GBP2),
            'Lifetime value per customer (gross profit / churn)':
                (f"=IF({A('monthly_churn', s)}=0,0,{A('units_per_customer', s)}*({ms}!M{R['Average price per unit']}-{A('cost_per_unit', s)}-{A('premium_mix', s)}*{A('payments_per_unit', s)}*{A('fee_covered_rate', s)})/{A('monthly_churn', s)})", GBP2),
            'LTV : CAC': (f"=IF(B{{cac}}=0,0,B{{ltv}}/B{{cac}})", '0.0'),  # filled below
            'CAC payback, months':
                (f"=IFERROR(B{{cac}}/({A('units_per_customer', s)}*({ms}!M{R['Average price per unit']}-{A('cost_per_unit', s)}-{A('premium_mix', s)}*{A('payments_per_unit', s)}*{A('fee_covered_rate', s)})),0)", '0.0'),
            f'Revenue, year {years}': (f"=Annual!{col(1 + years)}{ann[(s, 'Revenue')]}", GBP),
            f'Operating profit / (loss), year {years}': (f"=Annual!{col(1 + years)}{ann[(s, 'Operating profit / (loss)')]}", GBP),
            f'Cash at end of year {years}': (f"=Annual!{col(1 + years)}{ann[(s, 'Cash (end of year)')]}", GBP),
        })
    labels = list(lines[0].keys())
    rowof = {lab: i + 2 for i, lab in enumerate(labels)}
    for i, lab in enumerate(labels):
        r = i + 2
        su.cell(r, 1, lab)
        for s in range(3):
            formula, fmt = lines[s][lab]
            L = col(2 + s)
            formula = formula.replace('B{cac}', f"{L}{rowof['Customer acquisition cost (year 1 average)']}").replace('B{ltv}', f"{L}{rowof['Lifetime value per customer (gross profit / churn)']}")
            c = su.cell(r, 2 + s, formula)
            c.number_format = fmt
    su.column_dimensions['A'].width = 58
    for L in 'BCD':
        su.column_dimensions[L].width = 16

    # ---------- Checks ----------
    ch = wb.create_sheet('Checks')
    ch.append(['Check', 'Result (TRUE = passes)'])
    for c in ch[1]:
        c.font = BOLD
        c.fill = HEAD
    for s, name in enumerate(SCEN):
        ms = f"'Monthly {name}'"
        ch.append([f'{name}: year 1 revenue equals the sum of the months', f"=ABS({ms}!N{R['Revenue']}-SUM({ms}!B{R['Revenue']}:M{R['Revenue']}))<0.01"])
        ch.append([f'{name}: cash at end = opening cash + operating result - one-off costs + funding', f"=ABS({ms}!M{R['Cash (end of month)']}-({A('opening_cash', s)}+{ms}!N{R['Operating profit / (loss)']}-{ms}!N{R['One-off costs']}+{ms}!N{R['Funding in']}))<0.01"])
        ch.append([f'{name}: no revenue before the launch month', f"=SUMPRODUCT((COLUMN({ms}!B{R['Revenue']}:M{R['Revenue']})-1<{A('launch_month', s)})*{ms}!B{R['Revenue']}:M{R['Revenue']})=0"])
        ch.append([f'{name}: no negative customer counts', f"=MIN({ms}!B{R['Customers (end of month)']}:M{R['Customers (end of month)']})>=0"])
        ch.append([f'{name}: annual year 1 matches monthly', f"=ABS(Annual!B{ann[(s, 'Revenue')]}-{ms}!N{R['Revenue']})<0.01"])
    ch.append(['Scenarios ordered: conservative ≤ base ≤ optimistic year 1 revenue', "=AND(Summary!B2<=Summary!C2,Summary!C2<=Summary!D2)"])
    ch.append(['All checks pass', f"=AND(B2:B{ch.max_row})"])
    ch.column_dimensions['A'].width = 70
    ch.column_dimensions['B'].width = 22

    # ---------- Cover ----------
    cv = wb.create_sheet('Cover', 0)
    rows = [
        [inp.get('title', 'Financial model')],
        [inp.get('label', '')],
        [],
        ['Prepared by', inp.get('author', 'Chief Financial Officer')],
        ['Prepared on', inp.get('date', '')],
        ['Currency', 'GBP (£), net of VAT'],
        ['Period', f'12 months from {start}, then {years} years in total'],
        ['Status', inp.get('status', 'Draft: forecast, not actual performance')],
        [],
        ['How to use', 'Change the blue inputs on the Assumptions sheet (one column per scenario) and the month-by-month Schedules sheet (one-off costs, extra marketing, money coming in). Everything else is a formula.'],
        ['Kinds', 'Each input is labelled actual, forecast, estimate, assumption, benchmark or placeholder. Yellow = placeholder: the Founder must confirm or replace it.'],
        ['Checks', 'The Checks sheet must show TRUE for "All checks pass".'],
        [],
        ['Inputs needing Founder confirmation'],
    ] + [['', p] for p in placeholders] + ([['', 'None']] if not placeholders else [])
    for r in rows:
        cv.append(r)
    cv['A1'].font = Font(bold=True, size=16)
    cv['A2'].font = Font(bold=True, color='C00000')
    cv.column_dimensions['A'].width = 34
    cv.column_dimensions['B'].width = 110
    for r in range(4, cv.max_row + 1):
        cv.cell(r, 1).font = BOLD
        cv.cell(r, 2).alignment = Alignment(wrap_text=True)
    wb.save(out)
    return out


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    with open(sys.argv[1]) as fh:
        build(json.load(fh), sys.argv[2])
    print(f'Wrote {sys.argv[2]}')
