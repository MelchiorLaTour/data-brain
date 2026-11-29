// Part 46 (ChatGPT host): ChatGPT closes DataBrain between chats, so a refresh or a housekeeping pass that lived inside a server never finished and
// new files in approved folders were never added. A server that finds the folders ahead of the index starts a DETACHED catch-up worker.
//   Gate 1  a server is started, asked one search and killed within 2 s, on a brain with 3 new files (the refresh is slowed so the server cannot
//           finish it itself). With no further server, the 3 files end up indexed and the housekeeping pass runs, both in the worker.
//   Gate 2  5 quick server starts on a stale brain run exactly ONE worker (the others leave on its lock).
//   Gate 3  install check: newer files and nothing else wrong reads PARTIAL "catching up", not FAIL; an unhealthy search database, an unsafe row
//           or an out-of-scope row stays FAIL.
// Fake HOME, invented notes. Usage: node test_chatgpt_catchup_worker.mjs [server.mjs]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fakeHome, setupFromChat, sleep, startChatgpt, until, writeNotes } from './chatgpt-harness.mjs';

const script = path.resolve(process.argv[2] || process.env.DATABRAIN_SERVER || new URL('../mcp/server.mjs', import.meta.url).pathname);
const read = file => fs.readFile(file, 'utf8').catch(() => '');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const BASE = { DATABRAIN_FRESHNESS_CHECK_MS: '100', DATABRAIN_TEST_LOCK_POLL_MS: '200', DATABRAIN_TEST_HOUSEKEEPING_IDLE_MS: '500', DATABRAIN_TEST_NO_AUTO_CLOUD: '1' };

// A ready brain with three notes, its server stopped.
async function brain(name) {
  const h = await fakeHome(`catchup-${name}`);
  await writeNotes(h.docs, { 'Alpha.md': '# Alpha\nlantern ledger alphaword\n', 'Beta.md': '# Beta\ncopper kettle betaword\n', 'Gamma.md': '# Gamma\nmaple bench gammaword\n' });
  const s = startChatgpt({ home: h.home, script, env: BASE });
  await s.initialize();
  await setupFromChat(s, [h.docs]);
  await s.stop();
  await sleep(300);
  const stateDir = path.join(h.dataHome, '.databrain');
  return {
    ...h, stateDir,
    index: () => read(path.join(h.dataHome, 'moc', 'index.tsv')),
    log: () => read(path.join(stateDir, 'stage-timing.log')),
    addThree: () => writeNotes(h.docs, { 'NewOne.md': '# One\nzephyrone quill\n', 'NewTwo.md': '# Two\nzephyrtwo quill\n', 'NewThree.md': '# Three\nzephyrthree quill\n' }),
  };
}
const workerLines = (log, word) => log.split('\n').filter(line => line.includes('catchup-worker') && line.includes(word));
const workerDone = b => async () => workerLines(await b.log(), 'finished').length > 0;

try {
  // ---------------- gate 1: the server dies, the worker finishes the update ----------------
  {
    const b = await brain('g1');
    await b.addThree();
    const passBefore = Number(await read(path.join(b.stateDir, 'housekeeping-last-pass'))) || 0;
    const startedAt = Date.now();
    const s = startChatgpt({ home: b.home, script, env: { ...BASE, DATABRAIN_TEST_UPDATE_DELAY_MS: '4000' }, detached: true });
    await s.initialize();
    await s.tool('databrain_search', { query: 'zephyrone' });
    assert(Date.now() - startedAt < 2000, `server started and asked within 2 s (${Date.now() - startedAt} ms)`);
    process.kill(-s.child.pid, 'SIGKILL');   // the whole process group, as an app closing the connection may do; a worker that is not detached dies here
    await sleep(300);
    assert(!alive(s.child.pid), 'the server is gone');
    assert.equal((await b.index()).includes('NewOne.md'), false, 'the server did not finish the update itself (the refresh is slowed past the kill)');
    await until(workerDone(b), 'the catch-up worker finished', 90000);
    const index = await b.index();
    for (const name of ['NewOne.md', 'NewTwo.md', 'NewThree.md']) assert(index.includes(name), `${name} is indexed by the worker`);
    const passAfter = Number(await read(path.join(b.stateDir, 'housekeeping-last-pass'))) || 0;
    assert(passAfter > passBefore && passAfter >= startedAt, `the housekeeping pass ran after the kill (${passBefore} -> ${passAfter})`);
    assert.equal(workerLines(await b.log(), ' started').length, 1, 'one worker ran');
    console.log('PASS gate 1: a server killed within 2 s; the detached worker indexed the 3 new files and ran housekeeping');
  }

  // ---------------- gate 2: five quick starts, one worker ----------------
  {
    const b = await brain('g2');
    await b.addThree();
    const servers = Array.from({ length: 5 }, () => startChatgpt({ home: b.home, script, env: { ...BASE, DATABRAIN_TEST_UPDATE_DELAY_MS: '3000' } }));
    await Promise.all(servers.map(s => s.initialize()));
    await sleep(2500);
    await Promise.all(servers.map(s => s.stop()));
    await until(workerDone(b), 'the catch-up worker finished', 90000);
    await sleep(500);
    const started = workerLines(await b.log(), ' started');
    assert.equal(started.length, 1, `exactly one catch-up worker ran:\n${workerLines(await b.log(), '').join('\n')}`);
    assert((await b.index()).includes('NewThree.md'), 'and it indexed the new files');
    console.log(`PASS gate 2: 5 quick server starts ran 1 worker (${workerLines(await b.log(), 'launching').length} launched, the rest left on the lock)`);
  }

  // ---------------- gate 3: the install check row ----------------
  const verifyRow = async (b, label) => {
    const s = startChatgpt({ home: b.home, script, env: { ...BASE, DATABRAIN_TEST_UPDATE_DELAY_MS: '60000' } });   // the worker stays in its slowed refresh: the check sees the damage
    await s.initialize();
    const text = await s.tool('databrain_verify_install');
    await s.stop();
    const row = text.split('\n').find(line => /^[A-Z]+: Selected-source health/.test(line)) || '';
    assert(row, `${label}: a Selected-source health row:\n${text}`);
    assert(!/please|you should|tell the user|run databrain/i.test(row), `${label}: the row states facts only: ${row}`);
    return row;
  };
  {
    const b = await brain('g3a');
    await b.addThree();
    const row = await verifyRow(b, 'catching up');
    assert.equal(row, 'PARTIAL: Selected-source health — catching up: 3 new or changed files are being added (DataBrain started this itself)', row);
    assert(workerLines(await b.log(), 'launching').length >= 1, 'a worker was started, so "started this itself" is true');
    console.log('PASS gate 3a: new files only -> PARTIAL catching up');
  }
  {
    const b = await brain('g3b');
    await b.addThree();
    await fs.rm(path.join(b.dataHome, 'moc', 'fts.db'), { force: true });
    const row = await verifyRow(b, 'database');
    assert(row.startsWith('FAIL: Selected-source health') && /search database unhealthy/.test(row), row);
    console.log('PASS gate 3b: unhealthy search database + new files -> FAIL');
  }
  {
    const b = await brain('g3c');
    await b.addThree();
    const beta = path.join(b.docs, 'Beta.md');
    await fs.rename(beta, path.join(b.docs, 'Beta-real.txt'));
    await fs.symlink(path.join(b.docs, 'Beta-real.txt'), beta);   // an indexed path that is now a link: unsafe
    const row = await verifyRow(b, 'unsafe');
    assert(row.startsWith('FAIL: Selected-source health'), row);
    console.log('PASS gate 3c: unsafe row + new files -> FAIL');
  }
  {
    const b = await brain('g3d');
    await b.addThree();
    const outside = path.join(b.home, 'Elsewhere');
    await writeNotes(outside, { 'Gamma.md': '# Gamma\nmaple bench gammaword\n' });
    const indexPath = path.join(b.dataHome, 'moc', 'index.tsv');
    const text = await read(indexPath);
    const stored = `~${b.docs.slice((await fs.realpath(b.home)).length)}/Gamma.md`;   // the index stores paths under HOME as ~/...
    assert(text.includes(`${stored}\t`), `the index stores Gamma as ${stored}`);
    await fs.writeFile(indexPath, text.replace(`${stored}\t`, '~/Elsewhere/Gamma.md\t'));   // same row count, one row outside the approved folders
    const row = await verifyRow(b, 'out of scope');
    assert(row.startsWith('FAIL: Selected-source health'), row);
    console.log('PASS gate 3d: out-of-scope row + new files -> FAIL');
  }
  console.log('PASS test_chatgpt_catchup_worker');
} finally {
  await sleep(200);
}
