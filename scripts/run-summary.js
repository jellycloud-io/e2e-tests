#!/usr/bin/env node
/**
 * The run summary that GitHub Actions mails at the end of a run (.github/workflows/e2e.yml):
 * reads the Playwright JSON report (playwright-report/results.json) and writes
 *   .generated/run-summary.html  the mail: run details, every test with its steps (time, result)
 *                                and its errors, the end of its output
 *   .generated/run-summary.txt   the attachment: the same as text, with the test's whole output
 * and the mail subject to $GITHUB_OUTPUT ("subject").
 * The output is what the tests print, which never includes passwords, tokens, codes or the API
 * key (see README "Security").
 *
 * Usage: node scripts/run-summary.js [results.json]
 */
const fs = require('fs');
const path = require('path');

const reportFile = process.argv[2] || 'playwright-report/results.json';
const outDir = '.generated';
const env = process.env;
const TAIL_LINES = 60;

const stripAnsi = (s) => String(s ?? '').replace(/\u001b\[[0-9;]*m/g, '');
const esc = (s) => stripAnsi(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const secs = (ms) => {
  const s = Math.round((ms || 0) / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
};
const ICON = { passed: '✅', failed: '❌', timedOut: '⏱️', interrupted: '⛔', skipped: '⏭️' };

function readReport() {
  try {
    return JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  } catch (err) {
    return { missing: `${reportFile}: ${err.code === 'ENOENT' ? 'not found (the tests did not run)' : err.message}` };
  }
}

/** Every test result of the report: { title, file, project, status, duration, steps, errors, output }. */
function testsOf(report) {
  const tests = [];
  const walk = (suite, titles) => {
    const here = suite.title && !suite.title.endsWith('.js') ? [...titles, suite.title] : titles;
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        for (const r of t.results || []) {
          tests.push({
            title: [...here, spec.title].join(' › '),
            file: spec.file || suite.file,
            project: t.projectName,
            status: r.status,
            duration: r.duration,
            steps: r.steps || [],
            errors: (r.errors?.length ? r.errors : r.error ? [r.error] : []).map((e) => stripAnsi(e.message || e.value || e)),
            output: [...(r.stdout || []), ...(r.stderr || [])].map((o) => stripAnsi(o.text ?? '')).join(''),
          });
        }
      }
    }
    for (const s of suite.suites || []) walk(s, here);
  };
  for (const s of report.suites || []) walk(s, []);
  return tests;
}

function stepsHtml(steps) {
  if (!steps.length) return '';
  return `<ul>${steps
    .map((s) => {
      const failed = Boolean(s.error);
      const err = failed ? `<pre style="color:#b00020;margin:2px 0">${esc(stripAnsi(s.error.message || '').split('\n').slice(0, 6).join('\n'))}</pre>` : '';
      return `<li>${failed ? '❌' : '✅'} ${esc(s.title)} <span style="color:#666">(${secs(s.duration)})</span>${err}${stepsHtml(s.steps || [])}</li>`;
    })
    .join('')}</ul>`;
}

function stepsText(steps, depth = 1) {
  return steps
    .map((s) => {
      const line = `${'  '.repeat(depth)}${s.error ? '[FAILED]' : '[ok]'} ${stripAnsi(s.title)} (${secs(s.duration)})`;
      const err = s.error ? `\n${'  '.repeat(depth + 2)}${stripAnsi(s.error.message || '').split('\n').slice(0, 6).join(`\n${'  '.repeat(depth + 2)}`)}` : '';
      return line + err + (s.steps?.length ? `\n${stepsText(s.steps, depth + 1)}` : '');
    })
    .join('\n');
}

function main() {
  const report = readReport();
  const tests = report.missing ? [] : testsOf(report);
  const failed = tests.filter((t) => !['passed', 'skipped'].includes(t.status));
  const globalErrors = (report.errors || []).map((e) => stripAnsi(e.message || e.value || e));
  const name = env.TEST_NAME || tests.map((t) => t.title).join(', ') || 'E2E tests';
  const jobStatus = env.JOB_STATUS || '';
  const ok = !report.missing && tests.length > 0 && failed.length === 0 && globalErrors.length === 0 && jobStatus !== 'failure';
  const result = ok ? 'passed' : report.missing ? 'did not run' : 'FAILED';

  const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : '';
  const details = [
    ['Test', name],
    ['Result', `${ok ? '✅' : '❌'} ${result}${failed.length ? ` (${failed.length} of ${tests.length} failed)` : ''}`],
    ['Started', report.stats?.startTime ? new Date(report.stats.startTime).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : ''],
    ['Duration', report.stats ? secs(report.stats.duration) : ''],
    ['Environment', [env.STAGE, env.CONSOLE_URL].filter(Boolean).join(', ')],
    ['Branch / commit', [env.GITHUB_REF_NAME, (env.GITHUB_SHA || '').slice(0, 7)].filter(Boolean).join(' / ')],
    ['Started by', [env.GITHUB_ACTOR, env.GITHUB_EVENT_NAME].filter(Boolean).join(', ')],
    ['Run (report, trace, video)', runUrl],
  ].filter(([, v]) => v);

  const html = [
    `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px">`,
    `<h2>${ok ? '✅' : '❌'} E2E ${esc(name)}: ${result}</h2>`,
    `<table cellpadding="4" style="border-collapse:collapse">${details
      .map(([k, v]) => `<tr><td style="color:#666">${esc(k)}</td><td>${k.startsWith('Run') ? `<a href="${esc(v)}">${esc(v)}</a>` : esc(v)}</td></tr>`)
      .join('')}</table>`,
    report.missing ? `<p style="color:#b00020">${esc(report.missing)}</p>` : '',
    globalErrors.length ? `<h3>Errors outside the tests</h3>${globalErrors.map((e) => `<pre style="color:#b00020">${esc(e)}</pre>`).join('')}` : '',
    ...tests.map((t) => {
      const tail = t.output.split('\n').filter(Boolean).slice(-TAIL_LINES).join('\n');
      return [
        `<hr><h3>${ICON[t.status] || '❔'} ${esc(t.title)} <span style="color:#666;font-weight:normal">(${esc(t.project)}, ${t.status}, ${secs(t.duration)})</span></h3>`,
        t.errors.length ? `<h4>Errors</h4>${t.errors.map((e) => `<pre style="color:#b00020;white-space:pre-wrap">${esc(e)}</pre>`).join('')}` : '',
        `<h4>Steps</h4>${stepsHtml(t.steps) || '<p>(no steps)</p>'}`,
        tail ? `<h4>Output (last ${TAIL_LINES} lines; all of it in the attachment)</h4><pre style="background:#f6f6f6;padding:8px;white-space:pre-wrap">${esc(tail)}</pre>` : '',
      ].join('');
    }),
    `</div>`,
  ].join('\n');

  const text = [
    `E2E ${name}: ${result}`,
    ...details.map(([k, v]) => `${k}: ${v}`),
    report.missing || '',
    ...globalErrors.map((e) => `Error outside the tests:\n${e}`),
    ...tests.map((t) =>
      [
        `\n==== ${t.title} (${t.project}): ${t.status}, ${secs(t.duration)}`,
        t.errors.length ? `-- Errors\n${t.errors.join('\n\n')}` : '',
        `-- Steps\n${stepsText(t.steps) || '  (no steps)'}`,
        `-- Output\n${t.output}`,
      ]
        .filter(Boolean)
        .join('\n')
    ),
  ]
    .filter(Boolean)
    .join('\n');

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'run-summary.html'), html);
  fs.writeFileSync(path.join(outDir, 'run-summary.txt'), text);
  const subject = `[E2E${env.STAGE ? ` ${env.STAGE}` : ''}] ${name}: ${result}`;
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `subject=${subject}\n`);
  console.log(`${subject}\nWritten: ${outDir}/run-summary.html, ${outDir}/run-summary.txt`);
}

main();
