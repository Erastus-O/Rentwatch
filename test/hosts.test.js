// Links between the website, app and admin stay inside one environment: production, staging or localhost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteOrigin, appOrigin } from '../web/hosts.js';

test('each address links to the website and app of its own environment', () => {
  assert.equal(siteOrigin('app.rentwatch.org.uk'), 'https://rentwatch.org.uk');
  assert.equal(siteOrigin('admin.rentwatch.org.uk'), 'https://rentwatch.org.uk');
  assert.equal(siteOrigin('staging-app.rentwatch.org.uk'), 'https://staging.rentwatch.org.uk');
  assert.equal(siteOrigin('staging-admin.rentwatch.org.uk'), 'https://staging.rentwatch.org.uk');
  assert.equal(siteOrigin('localhost'), '');
  assert.equal(siteOrigin('rentwatch.org.uk'), '');
  assert.equal(appOrigin('staging.rentwatch.org.uk'), 'https://staging-app.rentwatch.org.uk');
  assert.equal(appOrigin('rentwatch.org.uk'), 'https://app.rentwatch.org.uk');
});
