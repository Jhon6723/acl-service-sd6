const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const pipeline = readFileSync(join(__dirname, '..', '.gitlab-ci.yml'), 'utf8');

function block(name) {
  const start = pipeline.indexOf(`${name}:\n`);
  assert.notEqual(start, -1, `missing ${name}`);
  return pipeline.slice(start).split(/\n(?=[^\s#])/)[0];
}

// Read the small workflow:rules subset used here. Fail on unsupported syntax
// instead of silently ignoring a new rule. This is not a GitLab CI linter.
function workflowRules() {
  const rules = [];
  for (const line of block('workflow').split('\n').slice(1)) {
    if (!line.trim() || line.trim() === 'rules:') continue;
    const condition = line.match(/^    - if: '([^']+)'$/);
    if (condition) {
      rules.push({ condition: condition[1], when: 'always' });
      continue;
    }
    const when = line.match(/^      when: (never|always)$/);
    assert.ok(when && rules.length, `unsupported workflow syntax: ${line}`);
    rules[rules.length - 1].when = when[1];
  }
  assert.ok(rules.length > 0);
  return rules;
}

function matches(condition, env) {
  return condition.split(' && ').every((clause) => {
    const comparison = clause.match(/^\$(\w+) == (?:"([^"]*)"|\$(\w+))$/);
    if (comparison) {
      const [, left, literal, right] = comparison;
      return (env[left] || '') === (right ? env[right] || '' : literal);
    }
    assert.match(clause, /^\$\w+$/, `unsupported condition: ${clause}`);
    return Boolean(env[clause.slice(1)]);
  });
}

function permitsPipeline(env) {
  const rule = workflowRules().find((r) => matches(r.condition, env));
  return Boolean(rule && rule.when !== 'never');
}

const base = { CI_PROJECT_ID: '88', CI_PIPELINE_SOURCE: 'push' };
for (const [name, variables, allowed] of [
  ['feature push', { CI_COMMIT_BRANCH: 'feature/image' }, true],
  ['develop push', { CI_COMMIT_BRANCH: 'develop' }, true],
  ['main push', { CI_COMMIT_BRANCH: 'main' }, true],
  ['duplicate branch push', { CI_COMMIT_BRANCH: 'feature/image', CI_OPEN_MERGE_REQUESTS: '88!1' }, false],
  ['same-project MR', { CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '88' }, true],
  ['MR before duplicate rule', { CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '88', CI_COMMIT_BRANCH: 'develop', CI_OPEN_MERGE_REQUESTS: '88!1' }, true],
  ['fork MR', { CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '99' }, false],
  ['fork MR with branch', { CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '99', CI_COMMIT_BRANCH: 'main' }, false],
  ['MR without source project', { CI_PIPELINE_SOURCE: 'merge_request_event' }, false],
  ['tag push', { CI_COMMIT_TAG: 'v1.0.0' }, false],
  ['manual branch with MR', { CI_PIPELINE_SOURCE: 'web', CI_COMMIT_BRANCH: 'develop', CI_OPEN_MERGE_REQUESTS: '88!1' }, true],
]) {
  test(`workflow: ${name}`, () => {
    assert.equal(permitsPipeline({ ...base, ...variables }), allowed);
  });
}

test('publication waits for both blocking test jobs and consumes the candidate digest artifact', () => {
  assert.match(block('stages'), /- build\s+- test\s+- deploy/);
  assert.match(block('build_image'), /--provenance=false/);
  assert.match(block('build_image'), /RepoDigests/);
  assert.match(block('build_image'), /dotenv: candidate\.env/);
  for (const job of ['verify_code', 'smoke_image', 'publish_image']) {
    // No needs or permissive failure rules may bypass the stage barrier.
    assert.doesNotMatch(block(job), /^  (?:needs|allow_failure|when|rules):/m);
    assert.match(block(job), new RegExp(`stage: ${job === 'publish_image' ? 'deploy' : 'test'}`));
  }
  assert.match(block('verify_code'), /npm ci/);
  for (const command of ['npm run build', 'npm run lint', 'npm run test:ci', 'npm test -- --ci']) {
    assert.ok(block('verify_code').includes(command));
  }
  for (const job of ['smoke_image', 'publish_image']) {
    assert.match(block(job), /dependencies:\n    - build_image/);
  }
  assert.match(block('publish_image'), /resource_group: registry-publication/);
  assert.match(block('publish_image'), /interruptible: false/);
  assert.doesNotMatch(block('publish_image'), /docker build\s/);
});
