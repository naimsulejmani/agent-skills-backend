#!/usr/bin/env node
'use strict';

// Exercise the shipped report gate as a CLI, without installing any scanner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { after, test } = require('node:test');

const gate = path.join(__dirname, '..', 'skills', 'constraint-driven-development', 'scripts', 'quality-gate.mjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-skills-quality-gate-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

function run(tool, report) {
  const file = path.join(scratch, 'report.json');
  fs.writeFileSync(file, typeof report === 'string' ? report : JSON.stringify(report));
  return spawnSync(process.execPath, [gate, tool, file], { encoding: 'utf8' });
}

function semgrep(...severities) {
  return {
    results: severities.map(severity => ({ extra: { severity } })),
    errors: [],
    paths: { scanned: ['cmd/api/main.go'] },
  };
}

function spectral(...severities) {
  return severities.map((severity, idx) => ({ code: `oas3-rule-${idx}`, severity }));
}

function sonarqube(status, conditions = []) {
  return { projectStatus: { status, conditions } };
}

for (const [tool, report] of [
  ['semgrep', semgrep()], ['semgrep', semgrep('INFO', 'WARNING', 'LOW', 'MEDIUM')],
  ['spectral', spectral()], ['spectral', spectral(1, 2, 3)],
  ['sonarqube', sonarqube('OK', [{ metricKey: 'new_duplicated_lines_density', status: 'OK' }])],
]) {
  test(`${tool}: clean or below-threshold findings pass: ${JSON.stringify(report)}`, () => {
    const result = run(tool, report);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /0 blocking/);
  });
}

for (const severity of ['ERROR', 'HIGH', 'CRITICAL']) {
  test(`semgrep: ${severity} fails the gate`, () => {
    const result = run('semgrep', semgrep('WARNING', severity));
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /1 blocking/);
  });
}

test('spectral: severity 0 (error) fails the gate', () => {
  const result = run('spectral', spectral(1, 2, 0));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /1 blocking/);
});

test('sonarqube: ERROR status fails the gate', () => {
  const result = run('sonarqube', sonarqube('ERROR', [
    { metricKey: 'new_duplicated_lines_density', status: 'ERROR', actualValue: '6.4' },
    { metricKey: 'new_coverage', status: 'OK', actualValue: '88.0' },
  ]));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /status=ERROR.*1 blocking/);
});

test('sonarqube: WARN status fails the gate', () => {
  const result = run('sonarqube', sonarqube('WARN', [
    { metricKey: 'new_reliability_rating', status: 'WARN' },
  ]));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /status=WARN.*1 blocking/);
});

const invalidReports = [
  ['semgrep', { ...semgrep(), errors: [{ message: 'Scan failed' }] }],
  ['semgrep', { ...semgrep(), paths: { scanned: [] } }],
  ['semgrep', { results: [], errors: [] }],
  ['semgrep', { ...semgrep(), errors: null }],
  ['semgrep', { ...semgrep(), results: null }],
  ['semgrep', semgrep('UNKNOWN')],
  ['semgrep', { ...semgrep(), results: [null] }],
  ['spectral', [{}]], ['spectral', [null]], ['spectral', { results: [] }],
  ['spectral', [{ code: '', severity: 0 }]],
  ['spectral', [{ code: 'oas3-schema', severity: 'error' }]],
  ['spectral', [{ code: 'oas3-schema', severity: 99 }]],
  ['spectral', [{ code: 'oas3-schema', severity: null }]],
  ['sonarqube', { projectStatus: null }],
  ['sonarqube', { projectStatus: { status: 'NONE', conditions: [] } }],
  ['sonarqube', { projectStatus: { status: 'OK' } }],
];
for (const [tool, report] of invalidReports) {
  test(`${tool}: unusable report fails closed: ${JSON.stringify(report)}`, () => {
    const result = run(tool, report);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /quality-gate:/);
  });
}

for (const tool of ['semgrep', 'spectral', 'sonarqube']) {
  for (const report of ['', '{', 'null', '{}']) {
    test(`${tool}: empty, malformed or incomplete JSON fails: ${JSON.stringify(report)}`, () => {
      assert.equal(run(tool, report).status, 2);
    });
  }
}

test('missing file, missing arguments and unsupported tool fail', () => {
  for (const args of [[], ['sonarqube'], ['other', 'report.json'], ['sonarqube', 'missing.json']]) {
    const result = spawnSync(process.execPath, [gate, ...args], { cwd: scratch, encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
  }
});
