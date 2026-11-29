// 0.2.1 part 45b (Mel, 2026-11-28): an invented healthy ChatGPT install reads PASS in the install check, not PARTIAL. The restart and the
// download (provenance) can't be checked from inside ChatGPT, so they are plain fact lines, not BLOCKED checks. Installed files that are checked
// and do not match their build record are still a FAIL. Real built zip, fake HOME, invented notes; GitHub is answered by a local stub
// (loaded with --import), whose release record is the installed build record marked clean. Nothing touches the network or the real home.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeHome, startChatgpt, until, writeNotes } from './chatgpt-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'databrain-healthy.'));
const build = spawnSync('bash', [path.join(root, 'setup/chatgpt/build.sh')], { env: { ...process.env, DATABRAIN_PACKAGING_OUT_DIR: path.join(work, 'out') }, encoding: 'utf8' });
assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);
execFileSync('ditto', ['-x', '-k', path.join(work, 'out/DataBrain-ChatGPT-MCP-0.2.1.zip'), path.join(work, 'unpacked')]);
const top = path.join(work, 'unpacked/DataBrain-ChatGPT-MCP-0.2.1');

const { home } = await fakeHome('healthy');
await writeNotes(path.join(home, 'Desktop'), { 'Garden.md': '# Garden plan\nTrellis code 7-Q-41 for the north fence. healthymarker\n' });
const installed = spawnSync(path.join(top, 'Installer - DataBrain ChatGPT MCP.command'), [], { env: { PATH: process.env.PATH, HOME: home, TMPDIR: work }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
assert.equal(installed.status, 0, installed.stdout + installed.stderr);
const dest = path.join(home, 'Library/Application Support/DataBrain/app/0.2.1');
// a release build is made from a clean tree; BUILDINFO.txt is outside the payload digest, so this changes nothing else
const buildinfoPath = path.join(dest, 'BUILDINFO.txt');
await fs.writeFile(buildinfoPath, readFileSync(buildinfoPath, 'utf8').replace('source_tree=dirty', 'source_tree=clean'));
const record = readFileSync(buildinfoPath, 'utf8');
const sha = record.match(/^engine_revision=(\w+)$/m)[1];

// the GitHub stub: the published v0.2.1 release with the three new asset names, the commit and the tag
const stub = path.join(work, 'github-stub.mjs');
await fs.writeFile(stub, `
const record = ${JSON.stringify(record)}; const sha = ${JSON.stringify(sha)};
const tag = 'v0.2.1'; const stem = 'DataBrain-ChatGPT-MCP-0.2.1';
const base = 'https://github.com/MelchiorLaTour/data-brain/releases/download/' + tag + '/';
const names = [stem + '.zip', stem + '.zip.sha256', stem + '.buildinfo.txt'];
globalThis.fetch = async input => {
  const url = String(input?.url ?? input);
  if (url.endsWith('/releases/tags/' + tag)) return new Response(JSON.stringify({ tag_name: tag, draft: false, prerelease: false, assets: names.map(name => ({ name, browser_download_url: base + name })) }));
  if (url.endsWith('/commits/' + sha)) return new Response(JSON.stringify({ sha }));
  if (url.endsWith('/git/ref/tags/' + tag)) return new Response(JSON.stringify({ object: { sha, type: 'commit' } }));
  if (url === base + stem + '.buildinfo.txt') return new Response(record);
  return new Response('not found', { status: 404 });
};`);

const config = readFileSync(path.join(home, '.codex/config.toml'), 'utf8');
const args = JSON.parse(config.match(/^args = (\[.*\])$/m)[1]);
const server = startChatgpt({ home, nodeArgs: ['--import', stub], env: { DATABRAIN_TEST_CONSENT: 'ask', CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'Codex Desktop' }, script: args[0], node: config.match(/^command = "(.*)"$/m)[1], extraArgs: args.slice(1) });
try {
  await server.initialize({ elicitation: { form: {}, url: {} } });
  server.answerWith(async params => ({ action: 'accept', content: { folders: params.requestedSchema.properties.folders.default } }));
  await server.tool('databrain_setup_start');
  await until(async () => {
    const status = await server.tool('databrain_setup_status');
    if (status.startsWith('SETUP PAUSED FOR PRIVACY REVIEW')) await server.tool('databrain_privacy', { action: 'decide', keep: [] });
    return /Stage: ready\./.test(status);
  }, 'setup reached ready', 240000);

  // 1. healthy: every check row passes, the two things that can't be checked here are facts, and the result is PASS
  const healthy = await server.tool('databrain_verify_install');
  const lines = healthy.split('\n');
  const rows = lines.filter(line => /^(?:PASS|PARTIAL|FAIL|BLOCKED): /.test(line));
  assert.deepEqual(rows.filter(line => !line.startsWith('PASS: ')), [], `every check row passes on a healthy install:\n${healthy}`);
  assert(/^PASS: GitHub release match/m.test(healthy) && /^PASS: Package identity/m.test(healthy), `identity and release rows are checked and pass:\n${healthy}`);
  assert(lines.some(line => line.startsWith("Restart check: can't be checked from here.")), `restart fact line:\n${healthy}`);
  assert(lines.some(line => line.startsWith("Download check: can't be checked from here.")), `download fact line:\n${healthy}`);
  assert(!/provenance/i.test(healthy), 'no provenance check row on ChatGPT');
  assert(lines[0].startsWith('Installed DataBrain audit: PASS'), `a healthy install reads PASS, not PARTIAL: ${lines[0]}`);

  // 2. a changed installed file is checked and does not match: FAIL, and the result is not PASS
  await fs.appendFile(path.join(dest, 'bin/look.sh'), '\n# changed after install\n');
  const broken = await server.tool('databrain_verify_install');
  assert(/^FAIL: Package identity — The installed package does not match its embedded payload digest\./m.test(broken), `a mismatched package is a FAIL:\n${broken}`);
  assert(broken.split('\n')[0].startsWith('Installed DataBrain audit: PARTIAL'), `a mismatched package does not read PASS: ${broken.split('\n')[0]}`);
} finally {
  await server.stop();
  await fs.rm(work, { recursive: true, force: true });
}
assert(!existsSync(path.join(work, 'out')));
console.log('PASS: ChatGPT healthy install (real zip, fake home, stubbed GitHub): the install check reads PASS with the restart and download lines as facts; a changed installed file is a FAIL.');
