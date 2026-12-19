# Generates docs/how-it-works.html: end-to-end flowcharts of RentWatch as inline SVG.
# Run: python3 scripts/flowcharts.py docs/how-it-works.html
import html, sys

LW, RH, PAD, HEAD = 236, 100, 16, 52
NW = 188

def esc(s): return html.escape(s, quote=True)

class D:
    def __init__(self, lanes=None, cols=None, rh=RH, nw=NW):
        self.lanes = lanes; self.cols = cols; self.rh = rh; self.nw = nw
        self.nodes = {}; self.edges = []
    def n(self, id, lane, row, text, kind='owner'):
        lines = text.split('\n')
        if kind == 'dec':
            w, h = (184, 78) if len(lines) <= 2 else (226, 112)
        else:
            w, h = self.nw, max(50, 20 + 15 * len(lines))
        x = PAD + lane * LW + LW / 2
        y = (HEAD if self.lanes else PAD) + row * self.rh + self.rh / 2
        self.nodes[id] = dict(x=x, y=y, w=w, h=h, lines=lines, kind=kind)
    def e(self, a, b, ports=None, label='', dash=False, via=None, at=None):
        self.edges.append(dict(a=a, b=b, ports=ports, label=label, dash=dash, via=via, at=at))

    def port(self, id, p):
        n = self.nodes[id]
        return {'l': (n['x'] - n['w'] / 2, n['y']), 'r': (n['x'] + n['w'] / 2, n['y']),
                't': (n['x'], n['y'] - n['h'] / 2), 'b': (n['x'], n['y'] + n['h'] / 2)}[p]

    def auto_ports(self, a, b):
        A, B = self.nodes[a], self.nodes[b]
        if abs(A['y'] - B['y']) < 1: return 'rl' if B['x'] > A['x'] else 'lr'
        if abs(A['x'] - B['x']) < 1: return 'bt' if B['y'] > A['y'] else 'tb'
        return ('r' if B['x'] > A['x'] else 'l') + ('t' if B['y'] > A['y'] else 'b')

    def route(self, e):
        ports = e['ports'] or self.auto_ports(e['a'], e['b'])
        p1, p2 = self.port(e['a'], ports[0]), self.port(e['b'], ports[1])
        if e['via']:
            return [p1, *e['via'], p2]
        h1, h2 = ports[0] in 'lr', ports[1] in 'lr'
        (x1, y1), (x2, y2) = p1, p2
        if h1 and h2:
            if abs(y1 - y2) < 1: return [p1, p2]
            mx = (x1 + x2) / 2; return [p1, (mx, y1), (mx, y2), p2]
        if not h1 and not h2:
            if abs(x1 - x2) < 1: return [p1, p2]
            my = (y1 + y2) / 2; return [p1, (x1, my), (x2, my), p2]
        if h1: return [p1, (x2, y1), p2]
        return [p1, (x1, y2), p2]

    def svg(self, label):
        out = []
        nl = len(self.lanes) if self.lanes else self.cols
        W = PAD * 2 + nl * LW
        maxb = max(n['y'] + n['h'] / 2 for n in self.nodes.values())
        H = int(maxb + PAD + 8)
        out.append(f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="{esc(label)}" style="min-width:{min(W, 760)}px">')
        out.append('<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker></defs>')
        if self.lanes:
            for i, (name, cls) in enumerate(self.lanes):
                x = PAD + i * LW
                out.append(f'<rect class="lane {cls}" x="{x + 3}" y="{PAD - 8}" width="{LW - 6}" height="{H - PAD}" rx="14"/>')
                out.append(f'<text class="lane-t" x="{x + LW / 2}" y="{PAD + 14}" text-anchor="middle">{esc(name)}</text>')
        # edges under nodes
        labels = []
        for e in self.edges:
            pts = self.route(e)
            d = ' '.join(f'{x:.1f},{y:.1f}' for x, y in pts)
            out.append(f'<polyline class="edge{" dash" if e["dash"] else ""}" points="{d}" marker-end="url(#ah)"/>')
            if e['label']:
                segs = list(zip(pts, pts[1:]))
                if e['at'] is not None: s = segs[e['at']]
                elif self.nodes[e['a']]['kind'] == 'dec': s = segs[0]
                else: s = max(segs, key=lambda s: abs(s[0][0] - s[1][0]) + abs(s[0][1] - s[1][1]))
                (ax, ay), (bx, by) = s
                lx, ly = (ax + bx) / 2, (ay + by) / 2
                labels.append((lx, ly, e['label']))
        for lx, ly, t in labels:
            w = len(t) * 6.4 + 12
            out.append(f'<rect class="lbl-bg" x="{lx - w / 2:.1f}" y="{ly - 10:.1f}" width="{w:.1f}" height="20" rx="10"/>')
            out.append(f'<text class="lbl" x="{lx:.1f}" y="{ly + 4:.1f}" text-anchor="middle">{esc(t)}</text>')
        for id, n in self.nodes.items():
            x, y, w, h, k = n['x'], n['y'], n['w'], n['h'], n['kind']
            if k == 'dec':
                out.append(f'<polygon class="n dec" points="{x},{y - h / 2} {x + w / 2},{y} {x},{y + h / 2} {x - w / 2},{y}"/>')
            else:
                rx = h / 2 if k in ('start', 'end') else 12
                out.append(f'<rect class="n {k}" x="{x - w / 2}" y="{y - h / 2}" width="{w}" height="{h}" rx="{rx}"/>')
            L = n['lines']; y0 = y - (len(L) - 1) * 15 / 2 + 4.5
            cls = 't-inv' if k in ('start', 'end') else 't'
            for i, line in enumerate(L):
                out.append(f'<text class="{cls}" x="{x}" y="{y0 + i * 15:.1f}" text-anchor="middle">{esc(line)}</text>')
        out.append('</svg>')
        return '\n'.join(out)

LANES = [('Landlord', 'l-owner'), ('RentWatch (automatic)', 'l-auto'), ('Tenant', 'l-tenant')]

# ---------- 1. The big picture ----------
d1 = D(LANES)
d1.n('a', 0, 0, 'Finds RentWatch\non the website', 'start')
d1.n('b', 0, 1, 'Creates an account\n14-day free trial')
d1.n('c', 0, 2, 'Sets up a tenancy\nin 7 guided steps')
d1.n('d', 1, 3, 'Sends the tenant\nan invitation', 'auto')
d1.n('e', 2, 4, 'Joins with invite\ncode and postcode', 'tenant')
d1.n('f', 1, 5, 'Posts the rent charge\non each due date', 'auto')
d1.n('g', 0, 6, 'Records receipts from\nthe bank statement')
d1.n('h', 1, 7, 'Fully paid by\nthe due date?', 'dec')
d1.n('i', 1, 8, 'Flags the shortfall\nto the landlord only', 'auto')
d1.n('j', 0, 9, 'Checks for holds, then\nsends a kind message')
d1.n('k', 2, 10, 'Pays, disputes or\nsuggests a plan', 'tenant')
d1.n('l', 1, 11, 'Repayment plan agreed\nand tracked', 'auto')
d1.n('m', 1, 12, 'Balance back\nto zero?', 'dec')
d1.n('n', 1, 13.2, 'Cleared: back to\nthe monthly cycle', 'end')
d1.n('o', 0, 13.2, 'Possession route\n(last resort)', 'end')
d1.e('a', 'b'); d1.e('b', 'c'); d1.e('c', 'd', 'rt', 'Invite')
d1.e('d', 'e', 'rt'); d1.e('e', 'f', 'lt', 'Joined')
d1.e('f', 'g', 'lt', 'Every month')
d1.e('g', 'h', 'rt')
fx, fy = d1.port('f', 'r'); hx, hy = d1.port('h', 'r')
d1.e('h', 'f', label='Yes: next month', via=[(hx + 26, hy), (hx + 26, fy)], ports='rr', at=1)
d1.e('h', 'i', 'bt', 'No')
d1.e('i', 'j', 'lt', 'Alert')
d1.e('j', 'k', 'rt', 'Message')
d1.e('k', 'l', 'lt')
d1.e('l', 'm', 'bt')
d1.e('m', 'n', 'bt', 'Yes')
d1.e('m', 'o', 'lt', 'No')

# ---------- 2. Getting started ----------
d2 = D(LANES)
d2.n('a', 0, 0, 'Clicks "Start free trial"\non the website', 'start')
d2.n('b', 0, 1, 'Enters name, email\nand password')
d2.n('c', 1, 2, 'Sends an email\nverification code', 'auto')
d2.n('d', 0, 3, 'Verifies email, then signs\nin with a security code')
d2.n('e', 1, 4, 'Starts the 14-day trial\n(£15 a month after)', 'auto')
d2.n('f', 0, 5, 'Steps 1–3: scope,\nproperty, agreement')
d2.n('g', 0, 6, 'Steps 4–7: rent, evidence,\ninvitation, confirm')
d2.n('h', 1, 7, 'Sends the invitation by\nemail, text or post', 'auto')
d2.n('i', 2, 8, 'Enters the invite\ncode and postcode', 'tenant')
d2.n('j', 1, 9, 'Code and\npostcode match?', 'dec')
d2.n('k', 2, 10, 'Is this your\ntenancy?', 'dec')
d2.n('l', 2, 11.2, 'Tenant login created:\nsees the statement', 'end')
d2.n('m', 1, 11.2, 'Invitation cancelled,\nlandlord told', 'auto')
d2.e('a', 'b'); d2.e('b', 'c', 'rt'); d2.e('c', 'd', 'lt', 'Code')
d2.e('d', 'e', 'rt'); d2.e('e', 'f', 'lt', 'Add tenancy'); d2.e('f', 'g')
d2.e('g', 'h', 'rt'); d2.e('h', 'i', 'rt', 'Invite')
d2.e('i', 'j', 'bt')
jx, jy = d2.port('j', 'l'); ix, iy = d2.port('i', 'l')
d2.e('j', 'i', label='No: try again', via=[(jx - 22, jy), (jx - 22, iy)], ports='ll', at=1)
d2.e('j', 'k', 'rt', 'Yes')
d2.e('k', 'l', 'bt', 'Yes')
d2.e('k', 'm', 'lt', "No: \u201cThis isn't me\u201d")

# ---------- 3. Each month, and when rent falls short ----------
d3 = D(LANES)
d3.n('a', 1, 0, 'Rent due date arrives', 'start')
d3.n('b', 1, 1, 'Posts the charge\nfrom the agreement', 'auto')
d3.n('c', 0, 2, 'Ticks off receipts from\nthe bank statement')
d3.n('d', 0, 3, 'Marks the account\nreconciled')
d3.n('e', 1, 4, 'Anything owed after\nthe due date?', 'dec')
d3.n('f', 1, 5, 'Shortfall detected:\nlandlord alerted,\nnothing sent to tenant', 'auto')
d3.n('g', 0, 6, 'Any reason to\npause contact?', 'dec')
d3.n('h', 1, 6.9, 'Hold opened: contact\npaused until cleared', 'auto')
d3.n('i', 0, 7.5, 'Confirms the shortfall')
d3.n('j', 0, 8.5, 'Sends the supportive\nmessage RentWatch drafts')
d3.n('k', 1, 9.6, 'Safe to send now?', 'dec')
d3.n('l', 0, 10.7, 'Held back; reason\nshown to landlord')
d3.n('m', 2, 10.7, 'Gets the message with\na link to the statement', 'tenant')
d3.n('n', 2, 11.8, 'Replies in RentWatch', 'tenant')
d3.n('o', 1, 13, '"I\'ve paid" or "looks wrong":\nhold opened for a check', 'auto')
d3.n('p', 2, 13, 'Suggests an affordable\namount: plan (chart 4)', 'end')
d3.e('a', 'b'); d3.e('b', 'c', 'lt'); d3.e('c', 'd'); d3.e('d', 'e', 'rt')
ex, ey = d3.port('e', 'r'); ax, ay = d3.port('a', 'r')
d3.e('e', 'a', label='No: up to date', via=[(ex + 26, ey), (ex + 26, ay)], ports='rr', at=1)
d3.e('e', 'f', 'bt', 'Yes')
d3.e('f', 'g', 'lt')
d3.e('g', 'h', 'rt', 'Yes')
d3.e('g', 'i', 'bt', 'No')
d3.e('i', 'j')
d3.e('j', 'k', 'rt')
d3.e('k', 'l', 'lt', 'No')
d3.e('k', 'm', 'rt', 'Yes')
d3.e('m', 'n')
d3.e('n', 'o', 'lt')
d3.e('n', 'p', 'bt')

# ---------- 4. Agreeing and tracking a plan ----------
d4 = D(LANES)
d4.n('a', 0, 0, 'Landlord proposes\na plan', 'start')
d4.n('b', 2, 0, 'Tenant suggests\na plan', 'start')
d4.n('c', 1, 1, 'Saves it as a version\nboth sides can see', 'auto')
d4.n('d', 1, 2.2, "Other side's\nanswer?", 'dec')
d4.n('e', 1, 3.4, 'Plan agreed', 'auto')
d4.n('u', 0, 3.4, 'If on Universal Credit:\nask for direct payments')
d4.n('f', 1, 4.5, 'Each payment covers\ncurrent rent first,\nthen the plan', 'auto')
d4.n('g', 1, 5.8, 'On track?', 'dec')
d4.n('h', 1, 7, 'Balance reaches £0', 'auto')
d4.n('i', 1, 8.1, 'Cleared', 'end')
d4.n('j', 0, 7, 'Opens a review')
d4.n('k', 0, 8.3, 'Agree a\nnew plan?', 'dec')
d4.n('z', 0, 9.6, 'Possession route\n(chart 5)', 'end')
d4.e('a', 'c', 'rt'); d4.e('b', 'c', 'lt')
d4.e('c', 'd', 'bt')
cx, cy = d4.port('c', 'r'); dx, dy = d4.port('d', 'r')
d4.e('d', 'c', label='Counter: new version', via=[(dx + 30, dy), (dx + 30, cy)], ports='rr', at=1)
d4.e('d', 'e', 'bt', 'Accept')
d4.e('e', 'u', 'lr', dash=True)
d4.e('e', 'f'); d4.e('f', 'g')
d4.e('g', 'h', 'bt', 'Yes')
d4.e('h', 'i')
d4.e('g', 'j', 'lt', 'No: behind')
d4.e('j', 'k')
kx, ky = d4.port('k', 'l'); c2x, c2y = d4.port('c', 'l')
d4.e('k', 'c', label='Yes', via=[(kx - 14, ky), (kx - 14, c2y + 0)], ports='ll', at=1)
d4.e('k', 'z', 'bt', 'No')

# ---------- 5. Possession, as a last resort ----------
L5 = [('Landlord', 'l-owner'), ('RentWatch (automatic)', 'l-auto'), ('Solicitor and court', 'l-law'), ('Tenant', 'l-tenant')]
d5 = D(L5)
d5.n('a', 0, 0, 'Plan failed or\nno engagement', 'start')
d5.n('b', 1, 1.2, 'Ground 8 check:\n3+ months unpaid,\nevidence in place?', 'dec')
d5.n('c', 0, 2.4, 'Fixes the blocking\nreasons it lists')
d5.n('d', 2, 2.4, 'Reviews and approves\nthe notice worksheet', 'law')
d5.n('e', 0, 3.6, 'Serves the notice\nand records how')
d5.n('f', 2, 4.7, 'Files the claim\n(N5 and N119)', 'law')
d5.n('g', 2, 5.8, 'Hearing and\npossession order', 'law')
d5.n('h', 2, 6.9, 'Enforcement: County\nCourt bailiff by default', 'law')
d5.n('t', 3, 4.7, 'Can pay, dispute or\nhand back keys any time', 'tenant')
d5.n('i', 1, 8.1, 'Verified return:\ntenancy closed', 'end')
d5.e('a', 'b', 'rt')
d5.e('b', 'c', 'lt', 'No')
d5.e('b', 'd', 'rt', 'Yes')
c3x, c3y = d5.port('c', 't'); bx_, by_ = d5.port('b', 'l')
d5.e('d', 'e', 'bt', 'Approved', at=1)
d5.e('c', 'b', 'rb', 'Re-check', at=0)
d5.e('e', 'f', 'bl', 'Proof of service')
d5.e('f', 'g'); d5.e('g', 'h')
d5.e('h', 'i', 'bt', 'Bailiff confirms')
d5.e('t', 'i', 'br', 'Hands back keys', dash=True)

# ---------- 6. Behind the scenes ----------
d6 = D(cols=4, rh=118, nw=158)
d6.n('w', 0, 0, 'Website (/)\npublic pages', 'start')
d6.n('a', 1, 0, 'App (/app): landlord\nand tenant screens')
d6.n('s', 2, 0, 'Server: checks every\nrule before saving', 'auto')
d6.n('db', 3, 0, 'Database: rent account,\nplans, evidence, audit')
d6.n('p', 2, 1, 'Payment provider\n(£15 subscription)', 'law')
d6.n('j', 3, 1, 'Background jobs: post\ncharges, spot shortfalls,\nsend checked messages', 'auto')
d6.e('w', 'a', 'rl', 'Sign in')
d6.e('a', 's', 'rl', 'Requests')
d6.e('s', 'db', 'rl', 'Saves')
d6.e('p', 's', 'tb', 'Signed update')
d6.e('j', 'db', 'tb', 'Reads, re-checks')

FIGS = [
  ('overview', 'The big picture', 'Every tenancy moves through the same loop: set up once, check rent each month, and step in early and kindly if it falls short.',
   d1, 'Overview: a landlord signs up, sets up a tenancy and invites the tenant. Each month RentWatch posts the rent, the landlord records receipts, and a shortfall leads to a kind message, a plan and, only if that fails, possession.',
   ['The <b>pink</b> boxes are things RentWatch does by itself. The landlord and tenant only ever see the same rent account.',
    'Most months the loop is short: rent is posted, the landlord ticks off the payment, and nothing else happens.']),
  ('start', 'Getting started', 'A landlord can go from the website to an invited tenant in about ten minutes.',
   d2, 'Getting started: the landlord creates and verifies an account, starts the trial, completes the seven setup steps, and RentWatch invites the tenant, who joins after the code and postcode are checked.',
   ['The seven setup steps are scope, property, agreement, rent, evidence, invitation and confirm. A half-finished setup is saved and can be resumed.',
    'Tenants never pay. If the invite reaches the wrong person, they can cancel it and the landlord is told.']),
  ('monthly', 'Each month, and when rent falls short', 'RentWatch never contacts a tenant on its own: it alerts the landlord, and blocks a message whenever contact would be unfair or unsafe.',
   d3, 'Monthly cycle: on each due date RentWatch posts the charge, the landlord reconciles receipts, and anything still owed raises a private alert. The landlord checks for reasons to pause, then sends a supportive message only if every safety check passes.',
   ['<b>Reasons to pause</b> (holds): the tenant disputes the figures, reports a payment not yet matched, has restricted contact, is in Breathing Space, or there is an urgent court matter.',
    '<b>Safety checks before any message</b>: no active hold, the account was reconciled in the last 24 hours, money is still owed, it is between 8am and 8pm, and no earlier message is still unanswered.']),
  ('plans', 'Agreeing and tracking a plan', 'Plans are recorded as versions both sides can see, and instalments are never added to the debt.',
   d4, 'Plans: either side proposes a plan, the other accepts or counters with a new version, and once agreed RentWatch applies each payment to current rent first and the plan second, until the balance is cleared or a review is needed.',
   ['If the tenant falls behind, the landlord opens a review and can agree a new plan. Possession is only considered when that fails.',
    'For tenants on Universal Credit, the landlord can prepare a request for direct (managed) payments with the figures filled in.']),
  ('possession', 'Possession, as a last resort', 'RentWatch prepares working notes only. A solicitor approves the notice and the court decides.',
   d5, 'Possession: RentWatch first checks Ground 8 (three or more months unpaid and the compliance evidence in place). Only then does a solicitor approve the notice, the landlord serves it, and the claim, hearing and enforcement follow. A tenancy closes only on a verified return.',
   ['If the Ground 8 check fails, RentWatch lists exactly why, for example an unprotected deposit or missing safety records.',
    'Any payment changes the balance, so the check runs again at every step. A court order alone never closes a tenancy.']),
  ('tech', 'Behind the scenes', 'The screens only ask; the server decides. Every rule is checked again on the server before anything is saved or sent.',
   d6, 'System: the website leads to the app, the app sends requests to the server, the server checks the rules and saves to the database. Background jobs post charges, spot shortfalls and re-check safety before sending any queued message, and the payment provider reports subscription changes with a signed update.',
   ['Money is stored in whole pence and dates use UK time, so balances never drift.',
    'Corrections are added as new linked entries; nothing in the rent account is ever overwritten.']),
]

LEGEND = '''<ul class="legend" aria-label="Key">
<li><svg viewBox="0 0 28 18" aria-hidden="true"><rect class="n owner" x="1" y="1" width="26" height="16" rx="5"/></svg>Landlord does this</li>
<li><svg viewBox="0 0 28 18" aria-hidden="true"><rect class="n auto" x="1" y="1" width="26" height="16" rx="5"/></svg>RentWatch does this automatically</li>
<li><svg viewBox="0 0 28 18" aria-hidden="true"><rect class="n tenant" x="1" y="1" width="26" height="16" rx="5"/></svg>Tenant does this</li>
<li><svg viewBox="0 0 28 18" aria-hidden="true"><rect class="n law" x="1" y="1" width="26" height="16" rx="5"/></svg>Solicitor, court or payment provider</li>
<li><svg viewBox="0 0 28 18" aria-hidden="true"><polygon class="n dec" points="14,1 27,9 14,17 1,9"/></svg>A decision</li>
<li><svg viewBox="0 0 28 18" aria-hidden="true"><line class="edge dash" x1="1" y1="9" x2="27" y2="9"/></svg>Optional or alternative path</li>
<li><svg viewBox="0 0 28 18" aria-hidden="true"><rect class="n end" x="1" y="1" width="26" height="16" rx="8"/></svg>Start or finish</li>
</ul>'''

CSS = '''
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#121014);--ink:light-dark(#131313,#f2eef1);--mute:light-dark(#6f6f6f,#a9a2a7);--line:light-dark(#ececec,#2c262b);
--pink:#f03c96;--pink-ink:light-dark(#c81f72,#ff8cc4);--well:light-dark(#f9f9f9,#1b171a);
--owner:light-dark(#ffffff,#1d191c);--owner-s:light-dark(#cfcfcf,#5a5258);
--auto:light-dark(#fde6f1,#3a1a2b);--auto-s:light-dark(#f03c96,#f06aae);
--tenant:light-dark(#efeaff,#241f3a);--tenant-s:light-dark(#8b74e8,#a493f0);
--law:light-dark(#fff6dc,#33290f);--law-s:light-dark(#d4a514,#d9b44a);
--dec:light-dark(#ffffff,#1d191c);--lane:light-dark(#fafafa,#171417);--lane2:light-dark(#fff7fb,#1c1419)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip;-webkit-font-smoothing:antialiased}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
header.top{padding:56px 0 28px}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:600;color:var(--ink)}
.mark{width:30px;height:30px;border-radius:9px;background:var(--pink);display:inline-grid;place-items:center}
h1{font-size:clamp(34px,5vw,52px);line-height:1.05;letter-spacing:-.035em;font-weight:500;margin:22px 0 14px;max-width:820px}
.lede{font-size:18px;color:var(--mute);max-width:680px;margin:0}
.scroll{overflow-x:auto}
nav.jump{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 90%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
nav.jump .wrap{display:flex;gap:6px;padding-top:10px;padding-bottom:10px;white-space:nowrap}
nav.jump a{flex:none;text-decoration:none;color:var(--mute);font-size:14px;padding:8px 12px;border-radius:999px}
nav.jump a:hover,nav.jump a:focus-visible{background:var(--well);color:var(--ink)}
a:focus-visible{outline:2px solid var(--pink);outline-offset:2px}
@media(max-width:900px){nav.jump{position:static}}
.legend{list-style:none;padding:16px 18px;margin:28px 0 0;display:flex;flex-wrap:wrap;gap:10px 22px;background:var(--well);border-radius:16px;font-size:14px;color:var(--mute)}
.legend li{display:flex;align-items:center;gap:8px}.legend svg{width:28px;height:18px}
section{padding-top:72px}
section h2{font-size:clamp(26px,3.4vw,36px);letter-spacing:-.03em;font-weight:500;line-height:1.1;margin:0 0 10px}
.step{display:inline-block;font-size:13px;font-weight:500;color:var(--pink-ink);margin-bottom:10px}
section > p{color:var(--mute);font-size:17px;max-width:720px;margin:0 0 24px}
figure{margin:0;border:1px solid var(--line);border-radius:22px;padding:18px}
figure svg{display:block;width:100%;height:auto;color:var(--ink);font-family:inherit}
figcaption{font-size:14px;color:var(--mute);margin-top:12px;padding:0 4px}
.notes{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-top:14px}
.notes p{margin:0;background:var(--well);border-radius:16px;padding:16px 18px;font-size:15px}
.notes b{font-weight:600}
footer{margin-top:80px;border-top:1px solid var(--line);padding:24px 0 40px;font-size:13px;color:var(--mute)}
/* diagram */
.lane{fill:var(--lane)}.lane.l-auto{fill:var(--lane2)}
.lane-t{font-size:13px;font-weight:600;fill:var(--mute)}
.n{stroke-width:1.5}
.n.owner{fill:var(--owner);stroke:var(--owner-s)}
.n.auto{fill:var(--auto);stroke:var(--auto-s)}
.n.tenant{fill:var(--tenant);stroke:var(--tenant-s)}
.n.law{fill:var(--law);stroke:var(--law-s)}
.n.dec{fill:var(--dec);stroke:currentColor;stroke-width:1.6}
.n.start,.n.end{fill:var(--pink);stroke:var(--pink)}
.t{font-size:12.5px;fill:currentColor}
.t-inv{font-size:12.5px;fill:#fff;font-weight:500}
.edge{fill:none;stroke:currentColor;stroke-width:1.4;stroke-linejoin:round;opacity:.75}
.edge.dash{stroke-dasharray:5 4}
.lbl-bg{fill:var(--bg);stroke:var(--line)}
.lbl{font-size:11.5px;fill:var(--pink-ink);font-weight:500}
'''

body = []
for i, (id, title, point, d, cap, notes) in enumerate(FIGS, 1):
    body.append(f'''<section id="{id}" aria-labelledby="{id}-h">
<span class="step">Chart {i} of {len(FIGS)}</span>
<h2 id="{id}-h">{esc(title)}</h2>
<p>{esc(point)}</p>
<figure><div class="scroll">{d.svg(cap)}</div><figcaption>{esc(cap)}</figcaption></figure>
<div class="notes">{''.join(f'<p>{n}</p>' for n in notes)}</div>
</section>''')

nav = ''.join(f'<a href="#{id}">{i}. {esc(t)}</a>' for i, (id, t, *_ ) in enumerate(FIGS, 1))
page = f'''<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>How RentWatch works</title>
<meta name="claude:search" content="Flowcharts explaining how RentWatch works end to end: signing up, setting up a tenancy, inviting a tenant, the monthly rent check, what happens when rent falls short, repayment plans, possession as a last resort, and how the system fits together. Swimlane diagrams with landlord, automatic and tenant lanes in white and pink.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>{CSS}</style>
</head>
<body>
<header class="top"><div class="wrap">
<span class="brand"><span class="mark" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg></span>RentWatch</span>
<h1>How RentWatch works, from first visit to a cleared balance</h1>
<p class="lede">One rent account that landlord and tenant both see. These six charts follow it end to end: who does each step, what RentWatch does by itself, and where it deliberately stops and waits.</p>
{LEGEND}
</div></header>
<nav class="jump" aria-label="Charts"><div class="wrap scroll">{nav}</div></nav>
<main class="wrap">
{''.join(body)}
</main>
<footer><div class="wrap">Describes the RentWatch pilot build, England only. RentWatch prepares working notes, never official documents; a housing solicitor reviews anything before it is served or filed.</div></footer>
</body>
</html>
'''
open(sys.argv[1], 'w').write(page)
print('ok', len(page))
