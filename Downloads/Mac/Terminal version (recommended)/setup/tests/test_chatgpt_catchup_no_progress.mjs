// Part 48 (ChatGPT host): the catch-up worker looped "index stale -> refresh -> look again" with no check that a refresh changed anything. A file
// that can never reach the index (Part 47 found one: a file DataBrain may not open) kept the worker refreshing until its 2-hour limit, and again at
// every start, while the install check said "catching up". Here the file stays out by a different means: a test hook makes ingest drop it silently
// (DATABRAIN_TEST_INGEST_DROP; no permissions involved, and it is not listed in ingest-skipped.tsv, so the Part 19 path never sees it).
//   Gate  the worker stops after at most 3 refreshes and logs a "finished:" outcome that says no progress was made; the stuck file is parked, so
//         the next server start launches no worker for it; the install check row does not say "catching up"; a later real edit to the file is
//         picked up again (hook off: the worker indexes it).
// Fake HOME, invented notes. Usage: node test_chatgpt_catchup_no_progress.mjs [server.mjs]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parkedAmong } from '../mcp/freshness-core.mjs';
import { fakeHome, setupFromChat, sleep, startChatgpt, until, writeNotes } from './chatgpt-harness.mjs';

const script = path.resolve(process.argv[2] || process.env.DATABRAIN_SERVER || new URL('../mcp/server.mjs', import.meta.url).pathname);
const read = file => fs.readFile(file, 'utf8').catch(() => '');
// The time limit is short so a worker without the progress check ends (red) in a minute instead of two hours.
const BASE = { DATABRAIN_FRESHNESS_CHECK_MS: '100', DATABRAIN_TEST_LOCK_POLL_MS: '200', DATABRAIN_TEST_HOUSEKEEPING_IDLE_MS: '500', DATABRAIN_TEST_NO_AUTO_CLOUD: '1', DATABRAIN_TEST_CATCHUP_MAX_MS: '60000' };
const DROP = { DATABRAIN_TEST_INGEST_DROP: 'Stuck.md' };

const h = await fakeHome('catchup-no-progress');
await writeNotes(h.docs, { 'Alpha.md': '# Alpha\nlantern ledger alphaword\n', 'Beta.md': '# Beta\ncopper kettle betaword\n' });
{
  const s = startChatgpt({ home: h.home, script, env: BASE });
  await s.initialize();
  await setupFromChat(s, [h.docs]);
  await s.stop();
  await sleep(300);
}
const stateDir = path.join(h.dataHome, '.databrain');
const stuck = path.join(h.docs, 'Stuck.md');
const index = () => read(path.join(h.dataHome, 'moc', 'index.tsv'));
const logSince = async mark => (await read(path.join(stateDir, 'stage-timing.log'))).split('\n').slice(mark);
const logLength = async () => (await read(path.join(stateDir, 'stage-timing.log'))).split('\n').length - 1;
const workerLines = (lines, word) => lines.filter(line => line.includes('catchup-worker') && line.includes(word));

try {
  // One normal new file (a refresh adds it: progress) and one that ingest always drops.
  await writeNotes(h.docs, { 'Fresh.md': '# Fresh\nharbor quill freshword\n', 'Stuck.md': '# Stuck\nharbor quill stuckword\n' });
  let mark = await logLength();
  {
    const s = startChatgpt({ home: h.home, script, env: { ...BASE, ...DROP } });
    await s.initialize();   // the start finds the index stale and launches the worker
    await sleep(2500);
    await s.stop();
  }
  await until(async () => workerLines(await logSince(mark), 'finished').length > 0, 'the catch-up worker finished', 120000);
  const lines = await logSince(mark);
  const refreshes = lines.filter(line => line.includes('\trefresh-plan\t')).length;
  const finished = workerLines(lines, 'finished:')[0];
  assert((await index()).includes('Fresh.md'), 'the normal new file was indexed');
  assert(!(await index()).includes('Stuck.md'), 'the hook kept Stuck.md out of the index');
  // At most 3; here exactly 2: the first adds Fresh.md and leaves Stuck.md out, the second leaves it out again (no progress). A third would be a
  // refresh after the worker already knew it makes no progress.
  assert(refreshes <= 3 && refreshes === 2, `the worker stopped after the second refresh, the one that made no progress (${refreshes}): ${finished}`);
  assert(/no progress/i.test(finished), `the outcome says no progress was made: ${finished}`);
  assert((await parkedAmong(path.join(stateDir, 'left-out.json'), [stuck])).has(stuck), 'the stuck file is parked (left-out.json)');
  console.log(`PASS 1: ${refreshes} refreshes, then "${finished.split('\t').pop()}"; the file is parked`);

  // The next start: nothing to catch up, so no worker is launched for the parked file; the install check does not say "catching up".
  mark = await logLength();
  {
    const s = startChatgpt({ home: h.home, script, env: { ...BASE, ...DROP } });
    await s.initialize();
    await sleep(2000);
    const text = await s.tool('databrain_verify_install');
    await s.stop();
    const row = text.split('\n').find(line => /^[A-Z]+: Selected-source health/.test(line)) || '';
    assert(row, `a Selected-source health row:\n${text}`);
    assert(!/catching up/i.test(row), `the row does not say catching up for a parked file: ${row}`);
    await sleep(500);
    // The stopped worker left the housekeeping pass waiting, so a worker may start for that; it must not refresh for the parked file.
    await until(async () => workerLines(await logSince(mark), 'launching').length === workerLines(await logSince(mark), 'finished').length, 'any worker of this start finished', 60000);
    const after = await logSince(mark);
    assert.equal(after.filter(line => line.includes('\trefresh-plan\t')).length, 0, `no refresh for the parked file:\n${after.join('\n')}`);
    assert(workerLines(after, 'finished').every(line => /index current/.test(line)), `a worker of this start found the index current:\n${after.join('\n')}`);
    console.log(`PASS 2: the next start made no refresh (${workerLines(after, 'launching').length} worker(s) for the waiting housekeeping pass only); row: ${row}`);
  }

  // A real edit to the parked file, with ingest working again: it is tried again and indexed.
  await sleep(1100);   // a different modification time, whatever the clock resolution
  await fs.writeFile(stuck, '# Stuck\nharbor quill stuckword, edited\n');
  mark = await logLength();
  {
    const s = startChatgpt({ home: h.home, script, env: BASE });
    await s.initialize();
    await sleep(2500);
    await s.stop();
  }
  await until(async () => workerLines(await logSince(mark), 'finished').length > 0, 'the catch-up worker finished after the edit', 120000);
  assert((await index()).includes('Stuck.md'), `the edited file is indexed: ${workerLines(await logSince(mark), 'finished')[0]}`);
  console.log('PASS 3: a later real edit is picked up again');
  console.log('PASS test_chatgpt_catchup_no_progress');
} catch (error) {
  console.log((await logSince(0)).slice(-40).join('\n'));   // the stage log of this fake brain (invented notes), to see what the worker did
  throw error;
} finally {
  await sleep(200);
}
