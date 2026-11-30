// ChatGPT host (Mel, 2026-11-30): files DataBrain does not read (pictures, empty files) are normal on every Mac. They are counted in the
// Selected-source health row but do not make it PARTIAL. An unreadable file (DataBrain was blocked from something it should read) still does.
//   Gate 1  a ready brain with a picture and an empty file -> PASS, and the row still counts them.
//   Gate 2  a brain with a file DataBrain cannot open -> PARTIAL, freshness current, and no refresh loop (it can never be added).
// Fake HOME, invented notes. Usage: node test_chatgpt_health_skipped_files.mjs [server.mjs]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fakeHome, setupFromChat, sleep, startChatgpt, until, writeNotes } from './chatgpt-harness.mjs';

const script = path.resolve(process.argv[2] || process.env.DATABRAIN_SERVER || new URL('../mcp/server.mjs', import.meta.url).pathname);
const BASE = { DATABRAIN_FRESHNESS_CHECK_MS: '100', DATABRAIN_TEST_LOCK_POLL_MS: '200', DATABRAIN_TEST_HOUSEKEEPING_IDLE_MS: '500', DATABRAIN_TEST_NO_AUTO_CLOUD: '1' };

const h = await fakeHome('skipped-files');
let locked = null;
const homes = [h];
try {
  await writeNotes(h.docs, { 'Alpha.md': '# Alpha\nlantern ledger alphaword\n', 'Beta.md': '# Beta\ncopper kettle betaword\n', 'Empty.md': '' });
  await fs.writeFile(path.join(h.docs, 'Photo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
  const s = startChatgpt({ home: h.home, script, env: BASE });
  await s.initialize();
  await setupFromChat(s, [h.docs]);
  const row = async () => (await s.tool('databrain_verify_install')).split('\n').find(line => /^[A-Z]+: Selected-source health/.test(line)) || '';

  let first = '';
  await until(async () => /inventory reconciled/.test(first = await row()), 'inventory reconciled', 120000);
  assert(first.startsWith('PASS: Selected-source health'), `a picture and an empty file alone leave the row PASS:\n${first}`);
  assert(/unsupported [1-9]/.test(first) && /empty [1-9]/.test(first), `the skipped files are still counted:\n${first}`);
  console.log('PASS gate 1: unsupported + empty files only -> PASS, still counted');

  await s.stop();
  await sleep(300);

  // gate 2: a second brain where one file cannot be opened from the start
  const h2 = await fakeHome('skipped-files-locked');
  homes.push(h2);
  locked = path.join(h2.docs, 'Locked.md');
  await writeNotes(h2.docs, { 'Alpha.md': '# Alpha\nlantern ledger alphaword\n', 'Locked.md': '# Locked\nhidden quill lockedword\n' });
  await fs.chmod(locked, 0o000);
  const s2 = startChatgpt({ home: h2.home, script, env: BASE });
  await s2.initialize();
  await setupFromChat(s2, [h2.docs]);
  let second = '';
  await until(async () => /unreadable [1-9]/.test(second = (await s2.tool('databrain_verify_install')).split('\n').find(line => /^[A-Z]+: Selected-source health/.test(line)) || ''), 'the unreadable file is counted', 120000);
  assert(second.startsWith('PARTIAL: Selected-source health') && /freshness current/.test(second), `an unreadable file makes the row PARTIAL, and it is not "catching up" forever:\n${second}`);
  const refreshes = (await fs.readFile(path.join(h2.dataHome, '.databrain/stage-timing.log'), 'utf8')).split('\n').filter(line => /\trefresh\t.*\tjob-start\t/.test(line)).length;
  assert(refreshes <= 3, `the unreadable file does not keep DataBrain refreshing in a loop (${refreshes} refreshes)`);
  await s2.stop();
  console.log('PASS gate 2: an unreadable file -> PARTIAL');
  await sleep(300);
  console.log('PASS test_chatgpt_health_skipped_files');
} finally {
  if (locked) await fs.chmod(locked, 0o644).catch(() => {});
  for (const home of homes) await fs.rm(home.temp, { recursive: true, force: true });
}
