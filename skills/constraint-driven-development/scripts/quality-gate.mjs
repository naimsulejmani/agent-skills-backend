#!/usr/bin/env node
// Exit 0: below threshold; 1: blocking findings / failed gate; 2: unusable report or invocation.
import { readFileSync } from 'node:fs';

const [tool, file, ...extra] = process.argv.slice(2);
if (!['semgrep', 'spectral', 'sonarqube'].includes(tool) || !file || extra.length) {
  console.error('quality-gate: usage: node quality-gate.mjs <semgrep|spectral|sonarqube> <report.json>');
  process.exit(2);
}

try {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  if (tool === 'sonarqube') {
    // SonarQube / SonarCloud `/api/qualitygates/project_status` JSON payload.
    const ps = report?.projectStatus;
    if (!ps || typeof ps !== 'object' || !['OK', 'WARN', 'ERROR'].includes(ps.status)
        || !Array.isArray(ps.conditions)) {
      throw new Error('Incomplete SonarQube quality gate report');
    }
    const failed = ps.conditions.filter(c => c && typeof c === 'object' && ['ERROR', 'WARN'].includes(c.status));
    const blocking = ps.status === 'OK' ? 0 : Math.max(failed.length, 1);
    console.log(`sonarqube: status=${ps.status}, ${ps.conditions.length} conditions, ${blocking} blocking`);
    process.exitCode = blocking ? 1 : 0;
  } else {
    let levels;
    let allowed;
    let blocking;
    if (tool === 'semgrep') {
      if (!Array.isArray(report?.results) || !Array.isArray(report.errors)
          || report.errors.length || !Array.isArray(report.paths?.scanned)
          || !report.paths.scanned.length) {
        throw new Error('Incomplete scan');
      }
      levels = report.results.map(finding => finding?.extra?.severity);
      allowed = ['INFO', 'WARNING', 'ERROR', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
      blocking = ['ERROR', 'HIGH', 'CRITICAL'];
    } else {
      // Spectral OpenAPI JSON output is an array of diagnostics with numeric severity:
      // 0 = error, 1 = warning, 2 = info, 3 = hint.
      if (!Array.isArray(report)
          || report.some(finding => !finding || typeof finding !== 'object'
            || typeof finding.code !== 'string' || !finding.code.trim()
            || !Number.isInteger(finding.severity))) {
        throw new Error('Incomplete scan');
      }
      levels = report.map(finding => finding.severity);
      allowed = [0, 1, 2, 3];
      blocking = [0];
    }
    if (levels.some(level => !allowed.includes(level))) {
      throw new Error('Unknown severity');
    }
    const count = levels.filter(level => blocking.includes(level)).length;
    console.log(`${tool}: ${levels.length} findings, ${count} blocking`);
    process.exitCode = count ? 1 : 0;
  }
} catch {
  console.error('quality-gate: unreadable, incomplete, or unsupported report; check the scanner output');
  process.exitCode = 2;
}
