// 0.2.1 part 45 (Mel, 2026-11-28): on ChatGPT the install check's restart line is a neutral fact, "Restart check: can't be checked from here",
// not a BLOCKED check, so it never turns a healthy install's result into PARTIAL. The Claude host keeps its BLOCKED row (frozen).
// Invented data only, fake HOME.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fakeHome, startChatgpt } from './chatgpt-harness.mjs';
import { here } from './mcp-harness-0138.mjs';

const { home } = await fakeHome('restart-line');
const server = startChatgpt({ home });
try {
  await server.initialize();
  const audit = await server.tool('databrain_verify_install');
  const lines = audit.split('\n');
  // 1. the fact line is there, word for word, on its own line, with no check state in front of it
  assert(lines.some(line => line.startsWith("Restart check: can't be checked from here.")), `the restart fact line is shown:\n${audit}`);
  // 2. no check row about the restart: not BLOCKED, not PARTIAL, not FAIL, not even PASS
  assert(!lines.some(line => /^(?:PASS|PARTIAL|FAIL|BLOCKED):.*restart/i.test(line)), `the restart is not a check row:\n${audit}`);
  assert(!/unverified/i.test(lines.find(line => /restart/i.test(line)) || ''), 'the restart line does not say "unverified"');
  // 3. the overall result follows the check rows only: PARTIAL exactly when one of them is not PASS
  const states = lines.filter(line => /^(?:PASS|PARTIAL|FAIL|BLOCKED): /.test(line)).map(line => line.split(':')[0]);
  const expected = states.some(state => state !== 'PASS') ? 'PARTIAL' : 'PASS';
  assert(lines[0].startsWith(`Installed DataBrain audit: ${expected}`), `the result (${lines[0]}) follows the check rows (${states.join(', ')})`);
} finally { await server.stop(); }

// 4. on a healthy install every other row can be PASS, so the restart branch itself must never mark or set PARTIAL
// (checked in the source, because a dev tree can never be fully healthy: its build is dirty and not on GitHub)
const source = await fs.readFile(path.join(here, '../mcp/server.mjs'), 'utf8');
const branch = source.match(/if \(chatgptMode\) lines\.push\("Restart check:[^\n]*\n/)?.[0] ?? '';
assert(branch, 'the ChatGPT restart branch pushes a plain line');
assert(!/partial\s*=|mark\(/.test(branch), `the ChatGPT restart branch neither marks a check nor sets PARTIAL: ${branch}`);
console.log('PASS: ChatGPT install check: "Restart check: can\'t be checked from here" is a plain fact line, not a check, and does not make the result PARTIAL.');
