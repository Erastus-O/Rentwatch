// QA journey tester: AT03 reverse direction (pack file 13 AT03, L05, L28). The existing test
// (lettings-b "invites are single-use ...") checks the lead cannot see the joint applicant's income. This checks the
// other directions: the joint applicant and the guarantor cannot read or write the lead's or each other's finances.
// Every person and amount is fictional; the amounts are distinctive markers only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';
import { applicant, liveListing, myApp, WAIVER } from './lettings-helpers.js';

let env, o, hp;
before(async () => { env = await start(); o = await env.client().owner(); hp = await liveListing(o); });
after(() => env.close());

test('AT03-reverse: joint applicant and guarantor never receive the lead’s or each other’s income', async () => {
  const lead = await applicant(env, { name: 'Lead Q Fictional' });
  const joint = await applicant(env, { name: 'Joint Q Fictional' });
  const guar = await applicant(env, { name: 'Guarantor Q Fictional' });
  const { data: { id } } = await lead.post('/api/lettings/applications', { listingId: hp.id, waiver: WAIVER });
  for (const [c, role] of [[joint, 'joint'], [guar, 'guarantor']]) {
    const inv = await lead.post(`/api/lettings/applications/${id}/participants`, { role, name: c.name, email: c.email });
    assert.equal(inv.status, 200, JSON.stringify(inv.data));
    assert.equal((await c.post('/api/lettings/invites/claim', { token: inv.data.demo.token })).status, 200);
  }
  const marks = { lead: 313131, joint: 424242, guar: 535353 };
  const save = async (c, amount) => {
    const me = (await myApp(c, id)).me;
    const r = await c.post(`/api/lettings/participants/${me.participantId}/sections/income`, { values: { sources: [{ kind: 'employment', amount, period: 'monthly', basis: 'gross' }] }, rev: me.sections.income.rev });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return me.participantId;
  };
  const pid = { lead: await save(lead, marks.lead), joint: await save(joint, marks.joint), guar: await save(guar, marks.guar) };
  const views = { lead: JSON.stringify(await myApp(lead, id)), joint: JSON.stringify(await myApp(joint, id)), guar: JSON.stringify(await myApp(guar, id)) };
  for (const who of Object.keys(marks)) for (const other of Object.keys(marks)) {
    if (who === other) assert.ok(views[who].includes(String(marks[who])), `${who} sees own income`);
    else assert.ok(!views[who].includes(String(marks[other])), `${who} must not receive ${other}'s income`);
  }
  // Nor can they write each other's sections.
  assert.equal((await joint.post(`/api/lettings/participants/${pid.lead}/sections/income`, { values: {}, rev: 1 })).status, 404);
  assert.equal((await guar.post(`/api/lettings/participants/${pid.joint}/sections/income`, { values: {}, rev: 1 })).status, 404);
});
