// Tests for the restricted-guard hook (.claude/hooks/restricted-guard.mjs). Run: node --test company/tools/hook.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../../.claude/hooks/restricted-guard.mjs', import.meta.url));
const N = ['.company', 'restricted'].join('-'), H = homedir();
const run = inp => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ cwd: '/work', ...inp }), encoding: 'utf8', env: { ...process.env, COMPANY_RESTRICTED_DIR: '' } }).status;

test('blocks direct access to any restricted store', () => {
  const blocked = [
    { tool_name: 'Bash', tool_input: { command: `cat ~/${N}/records.json` } },
    { tool_name: 'Bash', tool_input: { command: `cat ${H}/${N}/tickets.json` } },
    { tool_name: 'Bash', tool_input: { command: `cd ~ && grep -r salary ${N}/` } },
    { tool_name: 'Bash', tool_input: { command: `ls $HOME/${N}` } },
    { tool_name: 'Bash', tool_input: { command: `ls /tmp/sandbox/${N}` } },
    { tool_name: 'Read', tool_input: { file_path: `${H}/${N}/records.json` } },
    { tool_name: 'Read', tool_input: { file_path: `/tmp/sandbox/${N}/records.json` } },
    { tool_name: 'Grep', tool_input: { pattern: 'salary', path: `${H}/${N}` } },
    { tool_name: 'Glob', tool_input: { pattern: `${H}/${N}/*` } },
    { tool_name: 'Edit', tool_input: { file_path: `/tmp/sandbox/${N}/access-log.md`, old_string: 'a', new_string: 'b' } },
  ];
  for (const b of blocked) assert.equal(run(b), 2, JSON.stringify(b));
});

test('allows the access-checked tool and documentation that only names the folder', () => {
  const allowed = [
    { tool_name: 'Bash', tool_input: { command: 'node company/tools/exec.mjs ticket stats' } },
    { tool_name: 'Bash', tool_input: { command: 'COMPANY_DIR=/tmp/sandbox/company node company/tools/exec.mjs record show RR-0001 --as chro --reason x' } },
    { tool_name: 'Bash', tool_input: { command: `echo "default: a \`${N}\` folder in the home directory" >> doc.md` } },
    { tool_name: 'Write', tool_input: { file_path: '/work/company/CLAUDE.md', content: `default ~/${N}` } },
    { tool_name: 'Read', tool_input: { file_path: '/work/company/CLAUDE.md' } },
  ];
  for (const a of allowed) assert.equal(run(a), 0, JSON.stringify(a));
});
