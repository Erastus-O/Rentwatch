#!/usr/bin/env node
// PreToolUse hook: blocks direct file access to the restricted store (customer tickets, HR records, legal matters).
// Restricted records are read only through `node company/tools/exec.mjs ticket|record … --as ROLE --reason …`, which
// checks access per record and logs every attempt. This hook stops agents going around it with Read, Grep, Glob,
// Edit, Write or shell commands such as cat. It applies to the main session and to every subagent.
//
// What counts as access (so that documentation merely naming the folder isn't blocked):
//   - file tools (Read, Edit, Write, NotebookEdit, Grep, Glob): the target path or search path is inside the store;
//   - Bash: the command names the store's path (absolute, ~/, $HOME/) or any path segment with the store's folder name.
// Limit: a determined process running as the same user can still reach the files by other means (for example a script
// that builds the path at run time). This is a guardrail; see company/CLAUDE.md §13.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
const NAME = '.company-restricted';
const dir = resolve(process.env.COMPANY_RESTRICTED_DIR || join(homedir(), NAME));
const ti = input.tool_input || {};
const tool = input.tool_name || '';

// Any folder with the store's name is protected (the default store, a configured one, or a test sandbox's).
const inStore = p => {
  if (typeof p !== 'string' || !p) return false;
  const abs = resolve(input.cwd || process.cwd(), p.replace(/^~(?=\/|$)/, homedir()));
  return abs.startsWith(dir) || abs.split('/').includes(NAME);
};
let blocked = false;
if (/^(Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob)$/.test(tool)) {
  blocked = [ti.file_path, ti.notebook_path, ti.path].some(inStore) || (tool === 'Glob' && inStore(ti.pattern));
} else if (tool === 'Bash' && typeof ti.command === 'string') {
  const c = ti.command;
  const forms = [dir, `~/${NAME}`, `$HOME/${NAME}`, '${HOME}/' + NAME];
  // the path in any written form, or any path segment with the store's name (…/.company-restricted, …/.company-restricted/x)
  blocked = forms.some(f => c.includes(f)) || /(^|[\s'"=:;(\/])\.company-restricted(\/|\s|$|['";)])/.test(c);
}
if (blocked) {
  process.stderr.write('Blocked: the restricted store (customer, HR and legal records) is only accessible through '
    + '`node company/tools/exec.mjs ticket|record … --as <your role> --reason <operational need>`, which checks access and logs it. '
    + 'For shared reports use `ticket stats` or `record stats` (aggregates only).\n');
  process.exit(2);
}
process.exit(0);
