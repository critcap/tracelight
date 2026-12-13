#!/usr/bin/env node
import { parseArgs, stripVTControlCharacters } from "node:util";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { record, replay, type App } from "./record.js";
import { evaluate } from "./evaluate.js";
import { baselinePath, readSnapshot, writeSnapshot, readConfig, writeArtifact } from "./files.js";
import { renderHtml, renderText } from "./report.js";
import { validateBaseline } from "./schema.js";

const help = `Tracelight · Snapshot testing for LLM apps

Usage
  tracelight record [--app ./agent.ts] [--baseline main] [--force]
  tracelight test   [--app ./agent.ts] [--baseline main] [--model MODEL]
  tracelight diff   --candidate FILE.json [--baseline main]

Options
  --app PATH         Trusted JS or TypeScript module exporting { cases, run }
  --baseline VALUE   Name in .tracelight/baselines or an explicit .json path
  --model MODEL      Override the model used by the app during record or test
  --config PATH      Gate settings and token prices (default: tracelight.json)
  --force            Overwrite an existing baseline during record
  --json PATH        Write a machine-readable report (test or diff)
  --html PATH        Write a self-contained interactive report (test or diff)
  --help, -h         Show this message

Exit codes: 0 passed, 1 regression, 2 invalid input or infrastructure error.`;

async function loadApp(path: string): Promise<App> {
  const app = (await import(pathToFileURL(resolve(path)).href)).default;
  if (typeof app?.run !== "function")
    throw new Error(`${path} must default-export an app with run(input, ctx)`);
  return app;
}

async function main(args: string[]) {
  if (!args.length || args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return;
  }
  const [command, ...rest] = args;
  if (!command || !["record", "test", "diff"].includes(command))
    throw new Error("Expected record, test or diff. Try --help.");
  const { values } = parseArgs({
    args: rest,
    options: {
      app: { type: "string" },
      baseline: { type: "string", default: "main" },
      model: { type: "string" },
      config: { type: "string" },
      force: { type: "boolean" },
      candidate: { type: "string" },
      html: { type: "string" },
      json: { type: "string" },
    },
  });
  for (const [key, value] of Object.entries(values))
    if (typeof value === "string" && !value.trim()) throw new Error(`--${key} cannot be empty`);
  if (command === "diff" && (!values.candidate || values.app || values.model))
    throw new Error("diff requires --candidate and does not run an app or model override");
  if (command !== "diff" && values.candidate) throw new Error("--candidate is only for diff");
  if (command !== "record" && values.force) throw new Error("--force is only for record");
  if (command === "record" && (values.html || values.json))
    throw new Error("Reports require test or diff");

  const path = baselinePath(values.baseline);
  const appPath = values.app ?? "./agent.ts";
  const config = await readConfig(values.config);
  const options = { model: values.model, prices: config.prices };
  if (command === "record") {
    if (!values.force && existsSync(path))
      throw new Error(`${path} already exists. Review it before using --force.`);
    const snapshot = await record(await loadApp(appPath), options);
    await writeSnapshot(path, snapshot, values.force);
    console.log(`Recorded ${snapshot.traces.length} cases → ${path}`);
    return;
  }
  const paths = new Set(
    [path, values.candidate ?? appPath, values.config ?? "tracelight.json"].map((p) => resolve(p)),
  );
  for (const output of [values.json, values.html]) {
    if (!output) continue;
    if (paths.has(resolve(output))) throw new Error("Inputs and report paths must be distinct");
    paths.add(resolve(output));
  }
  const baseline = validateBaseline(await readSnapshot(path));
  const candidate =
    command === "diff"
      ? await readSnapshot(values.candidate!)
      : await replay(baseline, (await loadApp(appPath)).run, options);
  const report = await evaluate(baseline, candidate, config);
  console.log(renderText(report));
  if (values.json) await writeArtifact(values.json, JSON.stringify(report, null, 2) + "\n");
  if (values.html) {
    await writeArtifact(values.html, renderHtml(report));
    console.log("HTML report → " + values.html);
  }
  if (!report.passed) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  console.error(
    "tracelight: " +
      stripVTControlCharacters(error instanceof Error ? error.message : String(error)),
  );
  process.exitCode = 2;
});
