const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');

const REPOSITORY = 'registry.example.com/group/acl-service';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const SHA = 'b'.repeat(40);
const CANDIDATE = `${REPOSITORY}/ci@${DIGEST}`;

async function runScript(t, script, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'acl-ci-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'docker'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.DOCKER_CALLS, JSON.stringify(args) + '\\n');
if (args[0] === 'buildx' && args[2] === 'inspect') {
  const digest = args.at(-1) === process.env.MISMATCH_TARGET
    ? 'sha256:' + 'c'.repeat(64) : process.env.EXPECTED_DIGEST;
  console.log('Name: image\\nDigest: ' + digest);
}
if (args[0] === 'run') console.log('smoke-container');
if (args[0] === 'inspect') console.log(process.env.CONTAINER_RUNNING || 'true');
if (args.includes(process.env.FAIL_COMMAND)) process.exit(17);
`, { mode: 0o755 });
  // Keep a simulated failed startup fast without changing the production loop.
  writeFileSync(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env };
  delete env.CI_COMMIT_BRANCH;
  delete env.CI_PIPELINE_SOURCE;
  Object.assign(env, {
    PATH: `${dir}:${process.env.PATH}`,
    DOCKER_CALLS: join(dir, 'calls.jsonl'),
    IMAGE_REPOSITORY: REPOSITORY,
    CI_COMMIT_SHA: SHA,
    CANDIDATE_IMAGE: CANDIDATE,
    EXPECTED_DIGEST: DIGEST,
    ...overrides,
  });
  const child = spawn('sh', [join(__dirname, script)], {
    cwd: dir, env, timeout: 15_000,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => { stdout += data; });
  child.stderr.on('data', (data) => { stderr += data; });
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
  assert.equal(result.signal, null, 'script must exit within the test timeout');
  const calls = existsSync(env.DOCKER_CALLS)
    ? readFileSync(env.DOCKER_CALLS, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    : [];
  return { result, calls, dir };
}

for (const [name, branch, source, alias] of [
  ['develop', 'develop', 'push', 'develop'],
  ['main', 'main', 'push', 'latest'],
  ['feature', 'feature/image', 'push', null],
  ['MR', '', 'merge_request_event', null],
  ['MR even with main set', 'main', 'merge_request_event', null],
  ['MR even with develop set', 'develop', 'merge_request_event', null],
]) {
  test(`publish: promotes the same digest and limits aliases for ${name}`, async (t) => {
    const { result, calls, dir } = await runScript(t, 'publish.sh', {
      CI_COMMIT_BRANCH: branch, CI_PIPELINE_SOURCE: source,
    });
    assert.equal(result.status, 0, result.stderr);
    const creates = calls.filter((args) => args[2] === 'create');
    const tags = [`${REPOSITORY}:${SHA}`];
    if (alias) tags.push(`${REPOSITORY}:${alias}`);
    assert.deepEqual(creates.map((args) => args[args.indexOf('--tag') + 1]), tags);
    assert.equal(calls.filter((args) => args[2] === 'inspect').length, tags.length);
    for (const args of creates) {
      assert.equal(args.at(-1), CANDIDATE);
      assert.ok(args.includes('--prefer-index=false'));
    }
    assert.equal(readFileSync(join(dir, 'publication.env'), 'utf8'),
      `PUBLISHED_IMAGE=${REPOSITORY}:${SHA}\nPUBLISHED_IMAGE_DIGEST=${REPOSITORY}@${DIGEST}\n`);
  });
}

for (const target of [`${REPOSITORY}:${SHA}`, `${REPOSITORY}:latest`]) {
  test(`publish: digest mismatch at ${target} fails without success evidence`, async (t) => {
    const { result, calls, dir } = await runScript(t, 'publish.sh', {
      CI_COMMIT_BRANCH: 'main', MISMATCH_TARGET: target,
    });
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(join(dir, 'publication.env')), false);
    if (target.endsWith(SHA)) {
      assert.equal(calls.filter((args) => args[2] === 'create').length, 1);
    }
  });
}

test('publish: registry failure blocks aliases and the success artifact', async (t) => {
  const { result, calls, dir } = await runScript(t, 'publish.sh', {
    CI_COMMIT_BRANCH: 'main', FAIL_COMMAND: 'create',
  });
  assert.notEqual(result.status, 0);
  assert.equal(calls.length, 1);
  assert.equal(existsSync(join(dir, 'publication.env')), false);
});

for (const candidate of [`${REPOSITORY}/ci:mutable`, `${REPOSITORY}/ci@sha256:abc`, `other/ci@${DIGEST}`]) {
  test(`publish: rejects invalid candidate ${candidate}`, async (t) => {
    const { result, calls, dir } = await runScript(t, 'publish.sh', { CANDIDATE_IMAGE: candidate });
    assert.notEqual(result.status, 0);
    assert.equal(calls.length, 0);
    assert.equal(existsSync(join(dir, 'publication.env')), false);
  });
}

test('smoke: runs the candidate without networking, uses internal liveness and cleans up', async (t) => {
  const { result, calls } = await runScript(t, 'smoke.sh');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls[0], ['pull', CANDIDATE]);
  const run = calls.find((args) => args[0] === 'run');
  assert.deepEqual(run, ['run', '--detach', '--network', 'none', '--env', 'OCR_API_URL=http://127.0.0.1:1', CANDIDATE]);
  assert.deepEqual(calls.find((args) => args[0] === 'exec'), ['exec', 'smoke-container', 'node', 'healthcheck.cjs']);
  assert.deepEqual(calls.at(-1), ['rm', '--force', 'smoke-container']);
});

test('smoke: early exit fails and preserves logs before cleanup', async (t) => {
  const { result, calls } = await runScript(t, 'smoke.sh', { CONTAINER_RUNNING: 'false' });
  assert.notEqual(result.status, 0);
  assert.deepEqual(calls.slice(-2), [['logs', 'smoke-container'], ['rm', '--force', 'smoke-container']]);
  assert.equal(calls.some((args) => args[0] === 'exec'), false);
});

test('smoke: liveness failures are bounded, fail the job and clean up', async (t) => {
  const { result, calls } = await runScript(t, 'smoke.sh', { FAIL_COMMAND: 'exec' });
  assert.notEqual(result.status, 0);
  assert.equal(calls.filter((args) => args[0] === 'exec').length, 30);
  assert.deepEqual(calls.slice(-2), [['logs', 'smoke-container'], ['rm', '--force', 'smoke-container']]);
});
