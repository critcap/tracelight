import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { diffWordsWithSpace } from "diff";
import type { CaseResult, Report } from "./evaluate.js";
import type { Trace } from "./schema.js";
import { css, filters } from "./viewer.js";

function ms(trace?: Trace) {
  return trace ? `${+trace.latencyMs.toFixed(2)} ms` : "—";
}
function cost(trace?: Trace) {
  return trace?.costUsd === undefined ? "—" : "$" + trace.costUsd.toFixed(6);
}
function excerpt(value: string) {
  const clean = JSON.stringify(value);
  return clean.length > 180 ? clean.slice(0, 177) + "…" : clean;
}
export function renderText(report: Report): string {
  const lines = ["", "Tracelight  /  " + report.total + " cases", ""];
  for (const r of report.results) {
    const trace = r.candidate;
    const scores = r.similarity !== undefined ? [`similarity ${r.similarity.toFixed(3)}`] : [];
    for (const grade of r.grades) scores.push(`${grade.name} ${grade.score}`);
    const metrics = [ms(trace), ...(trace?.costUsd !== undefined ? [cost(trace)] : []), ...scores];
    lines.push(`  ${r.failures.length ? "FAIL" : "PASS"}  ${r.id}   ${metrics.join(" · ")}`);
    for (const failure of r.failures) lines.push("        " + failure);
    for (const grade of r.grades) lines.push(`        ${grade.name}: ${grade.reason}`);
    if (r.baseline && trace && r.baseline.output !== trace.output) {
      lines.push("      − " + excerpt(r.baseline.output), "      + " + excerpt(trace.output));
    }
  }
  lines.push("", `${report.total - report.failed} passed · ${report.failed} failed`);
  return stripVTControlCharacters(lines.join("\n"));
}

function esc(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function outputs(before: string, after: string) {
  const parts = diffWordsWithSpace(before, after, { maxEditLength: 1000, timeout: 100 });
  if (!parts) return [esc(before), esc(after)];
  return [false, true].map((next) =>
    parts
      .map((p) => {
        if (next ? p.removed : p.added) return "";
        const text = esc(p.value);
        return p.removed || p.added ? `<mark>${text}</mark>` : text;
      })
      .join(""),
  );
}

function side(trace: Trace | undefined, output: string, label: string) {
  if (!trace) return `<section><h3>${label}</h3>Missing trace</section>`;
  return `<section><h3>${label}</h3><pre class="answer">${output || "<i>Empty output</i>"}</pre>
    <div class="meta">${ms(trace)} &nbsp;·&nbsp; ${cost(trace)} &nbsp;·&nbsp; ${trace.steps.length} steps</div>
    ${trace.steps
      .map((s, i) => {
        const title = s.type === "model" ? s.model : s.name;
        const replayed = s.type !== "model" && s.replayed;
        return `<details class="step"><summary><code>${i + 1} / ${s.type}</code> ${esc(title)} ${replayed ? " · replayed" : ""}</summary>
        <pre>${esc(JSON.stringify(s, null, 2))}</pre></details>`;
      })
      .join("")}</section>`;
}

function row(result: CaseResult, open: boolean) {
  const { baseline, candidate, failures, grades, similarity } = result;
  const [left, right] = outputs(baseline?.output ?? "", candidate?.output ?? "");
  const status = failures.length ? "fail" : "pass";
  const label =
    similarity === undefined
      ? baseline?.output === candidate?.output
        ? "Identical"
        : "Changed"
      : similarity.toFixed(3) + " similarity";
  return `<details class="case ${status}" ${open ? "open" : ""}>
  <summary><span class="badge">${status}</span><b>${esc(result.id)}</b>
    <span class="metric">${label}</span><span class="metric">${ms(candidate)}</span><span class="arrow">⌄</span>
  </summary>
  <div class="body">
    ${failures.map((s) => `<div class="issue">${esc(s)}</div>`).join("")}
    ${grades.map((g) => `<p><b>${esc(g.name)} · ${g.baselineScore !== undefined ? g.baselineScore + " → " : ""}${g.score}</b> &nbsp;${esc(g.reason)}</p>`).join("")}
    <h3>Input</h3><pre>${esc(JSON.stringify((baseline ?? candidate)!.input, null, 2))}</pre>
    <div class="pair">${side(baseline, left!, "Baseline")}${side(candidate, right!, "Candidate")}</div>
  </div></details>`;
}

export function renderHtml(report: Report): string {
  const logo = readFileSync(new URL("../assets/icon.svg", import.meta.url), "utf8");
  const passed = report.total - report.failed;
  const first = report.results.find((r) => r.failures.length) ?? report.results[0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
  <title>Tracelight · ${passed}/${report.total} passed</title><style>${css}</style></head>
  <body><header><div>${logo} Tracelight <span>Evaluation report</span></div></header>
  <main><div class="overview"><div><h1>${report.passed ? "All cases passed" : report.failed === 1 ? "1 regression" : report.failed + " regressions"}</h1>
    <p>${passed} of ${report.total} cases passed</p></div>
    <div class="bars" aria-hidden="true">${report.results
      .slice(0, 60)
      .map((r) => `<div class="${r.failures.length ? "bad" : ""}"></div>`)
      .join("")}</div></div>
  <nav aria-label="Filter results">
    <button aria-pressed="true" data-filter="case">All ${report.total}</button>
    <button aria-pressed="false" data-filter="fail">Failed ${report.failed}</button>
    <button aria-pressed="false" data-filter="pass">Passed ${passed}</button>
    <input type="search" aria-label="Search cases" placeholder="Search cases…"></nav>
  ${report.results.map((r) => row(r, r === first)).join("")}
  <p id="empty" hidden>No matching cases.</p>
  </main><script>${filters}</script></body></html>`;
}
