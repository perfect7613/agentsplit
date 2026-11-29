import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { TrialRecord, TrialSummary } from '@agentsplit/core';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const pct = (k: number, n: number) => (n ? `${((100 * k) / n).toFixed(0)}%` : '–');
const fmt = (x: number, d = 0) => (Number.isFinite(x) ? x.toLocaleString('en-US', { maximumFractionDigits: d }) : '–');

function group(rows: TrialSummary[]) {
  const n = rows.length;
  const tok = rows.map((r) => r.tokens).filter((t): t is number => t !== null);
  return {
    n,
    success: rows.filter((r) => r.success).length,
    correct: rows.filter((r) => r.correct).length,
    tokens: mean(tok),
    tokenCoverage: tok.length,
    seconds: mean(rows.map((r) => r.seconds)),
    actions: mean(rows.map((r) => r.actions)),
  };
}

const CSS = `body{font:14px/1.5 system-ui,sans-serif;margin:0;color:#1b2130;background:#f6f7fb}main{max-width:1180px;margin:0 auto;padding:24px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}.muted{color:#5d6679}
table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #dde2ec}th,td{padding:7px 10px;border-bottom:1px solid #edf0f5;text-align:left}
th{background:#f0f2f7;font-size:12px;text-transform:uppercase;letter-spacing:.03em}.ok{color:#0b7a3e;font-weight:600}.bad{color:#b42318;font-weight:600}
.frames{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:12px}.frames figure{margin:0;background:#fff;border:1px solid #dde2ec}
.frames img{width:100%;display:block}.frames figcaption{padding:6px 8px;font-size:12px}code{background:#eef1f6;padding:1px 4px;border-radius:3px}`;

/** Static report: per-variant summary, breakdown, and one replay page per trial. */
export async function writeReport(runDir: string): Promise<string> {
  const rows: TrialSummary[] = (await readFile(join(runDir, 'results.jsonl'), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .sort((a, b) => a.index - b.index);
  const protocol = existsSync(join(runDir, 'protocol.json')) ? JSON.parse(await readFile(join(runDir, 'protocol.json'), 'utf8')) : null;
  const out = join(runDir, 'report');
  await mkdir(out, { recursive: true });

  const graded = rows.filter((r) => r.status === 'graded' && r.variant);
  const variants = [...new Set(graded.map((r) => r.variant!))].sort();
  const cells = [...new Set(graded.map((r) => `${r.task} · ${r.difficulty}`))].sort();

  const summaryRows = variants
    .map((v) => {
      const g = group(graded.filter((r) => r.variant === v));
      return `<tr><td><b>${esc(v)}</b></td><td>${g.n}</td><td>${pct(g.success, g.n)} <span class="muted">(${g.success})</span></td><td>${pct(g.correct, g.n)} <span class="muted">(${g.correct})</span></td>
<td>${fmt(g.tokens)} <span class="muted">${g.tokenCoverage}/${g.n} reported</span></td><td>${fmt(g.seconds, 1)}</td><td>${fmt(g.actions, 1)}</td></tr>`;
    })
    .join('');

  const breakdown = cells
    .map((c) => {
      const tds = variants
        .map((v) => {
          const g = group(graded.filter((r) => r.variant === v && `${r.task} · ${r.difficulty}` === c));
          return `<td>${pct(g.success, g.n)} <span class="muted">of ${g.n}</span></td><td>${fmt(g.tokens)}</td><td>${fmt(g.seconds, 0)}s</td>`;
        })
        .join('');
      return `<tr><td>${esc(c)}</td>${tds}</tr>`;
    })
    .join('');

  const trialRows = rows
    .map(
      (
        r,
      ) => `<tr><td><a href="${esc(r.trialId)}.html">${esc(r.trialId)}</a></td><td>${esc(r.task)}</td><td>${esc(r.difficulty)}</td><td>${esc(r.variant ?? '–')}</td>
<td class="${r.correct ? 'ok' : 'bad'}">${r.correct === null ? esc(r.status) : r.correct ? 'correct' : 'wrong'}</td><td class="${r.success ? 'ok' : 'bad'}">${r.success ? 'yes' : 'no'}</td>
<td>${fmt(r.tokens ?? NaN)}</td><td>${r.seconds}</td><td>${r.actions}</td><td class="muted">${esc(r.failedChecks.join('; '))}</td></tr>`,
    )
    .join('');

  const head = (title: string) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>`;

  await writeFile(
    join(out, 'index.html'),
    `${head('AgentSplit report')}<h1>${esc(protocol?.name ?? 'AgentSplit run')}</h1>
<p class="muted">${esc(protocol?.hypothesis ?? '')}</p>
<p class="muted">Flag <code>${esc(protocol?.flagsmith?.flag)}</code> · agent ${esc(protocol?.agent?.model)} · budget ${fmt(protocol?.budget?.tokens)} tokens / ${fmt(protocol?.budget?.seconds)} s · ${rows.length} trials (${graded.length} graded)</p>
<p class="muted">The decision comes from the native Flagsmith result. This page explains it: what each variant cost and what the agent actually did.</p>
<h2>By variant</h2><table><tr><th>Variant</th><th>Trials</th><th>Success in budget (primary)</th><th>Correct</th><th>Mean tokens</th><th>Mean seconds</th><th>Mean actions</th></tr>${summaryRows}</table>
<h2>By task and difficulty</h2><table><tr><th>Cell</th>${variants.map((v) => `<th>${esc(v)} success</th><th>tokens</th><th>time</th>`).join('')}</tr>${breakdown}</table>
<h2>Trials</h2><table><tr><th>Trial</th><th>Task</th><th>Difficulty</th><th>Variant</th><th>Result</th><th>In budget</th><th>Tokens</th><th>Seconds</th><th>Actions</th><th>Failed checks</th></tr>${trialRows}</table>
</main></body></html>`,
  );

  for (const r of rows) {
    const dir = join(runDir, r.trialId);
    if (!existsSync(join(dir, 'trace.json'))) continue;
    const t: TrialRecord = JSON.parse(await readFile(join(dir, 'trace.json'), 'utf8'));
    const frames = (await readdir(dir)).filter((f) => f.endsWith('.png'));
    await mkdir(join(out, r.trialId), { recursive: true });
    for (const f of frames) await copyFile(join(dir, f), join(out, r.trialId, f));
    let lastAction = '';
    const figures = t.steps
      .map((s, i) => {
        if (!s.frame) {
          lastAction = `${s.action} ${JSON.stringify(s.args)}${s.error ? ` ⚠ ${s.error}` : ''}`;
          return '';
        }
        const cap = `#${i + 1} after: ${lastAction || 'start'}`;
        lastAction = '';
        return `<figure><a href="${r.trialId}/${s.frame}"><img loading="lazy" src="${r.trialId}/${s.frame}"></a><figcaption>${esc(cap)}</figcaption></figure>`;
      })
      .join('');
    await writeFile(
      join(out, `${r.trialId}.html`),
      `${head(r.trialId)}<p><a href="index.html">‹ All trials</a></p><h1>${esc(r.trialId)} · ${esc(r.variant ?? '–')}</h1>
<p><b>Instruction:</b> ${esc(t.instruction)}</p>
<p>${esc(t.status)} · driver ${esc(t.driver.status)} · ${fmt(t.totalTokens ?? NaN)} tokens · ${t.seconds.toFixed(1)} s · ${t.steps.length} actions · ${t.success ? '<span class="ok">success within budget</span>' : '<span class="bad">not a success</span>'}</p>
${t.driver.error ? `<p class="bad">${esc(t.driver.error)}</p>` : ''}
<h2>Grader checks</h2><table>${(t.verdict?.checks ?? []).map((c) => `<tr><td class="${c.pass ? 'ok' : 'bad'}">${c.pass ? 'pass' : 'fail'}</td><td>${esc(c.name)}</td><td class="muted">${esc(c.detail ?? '')}</td></tr>`).join('')}</table>
<h2>What changed</h2><pre>${esc(JSON.stringify(t.verdict?.changes ?? null, null, 2))}</pre>
<h2>What the agent saw</h2><p class="muted">Every screenshot returned to the agent, in order, captioned with the actions taken since the previous one.</p><div class="frames">${figures}</div>
</main></body></html>`,
    );
  }
  return join(out, 'index.html');
}
