// Creates a staff account for the admin platform. Run where DATABASE_URL points at the production database:
//   DATABASE_URL=... node scripts/add-staff.mjs "Full Name" email@rentwatch.org.uk manager,finance
// Prints a one-time password to hand over securely; the person must set up two-step verification at first sign-in.
import { randomBytes } from 'node:crypto';
import { openDb } from '../src/server/db.js';
import { makeOps, STAFF_ROLES } from '../src/server/ops.js';

const [name, email, roles] = process.argv.slice(2);
if (!name || !email || !roles) { console.error(`Usage: node scripts/add-staff.mjs "Name" email roles (roles: ${STAFF_ROLES.join(', ')})`); process.exit(1); }
const db = openDb(process.env.DB_FILE || 'data/rentwatch.db', process.env.DATABASE_URL ? { driver: 'pg', url: process.env.DATABASE_URL } : {});
const ops = makeOps(db);
const password = randomBytes(12).toString('base64url');
const s = await ops.addStaff({ name, email, password, roles: roles.split(',') }, 'cli');
console.log(`Created ${s.name} (${s.roles.join(', ')}). One-time password: ${password}`);
db.close();
