# Contributing to Tracelight

Use [GitHub Issues](https://github.com/critcap/tracelight/issues) for reproducible bugs, proposed features and public design discussion. Search for related work first. Keep examples small and replace private data with synthetic values.

## Local checks

With Node.js 22.18+ and Python 3.9+ installed, run the following from the repository root.

```sh
npm ci
npm test
npm run test:python
npm run format:check
npm run demo
```

Use `npm run format` to apply the TypeScript and fixture formatting. Tests mock provider requests and run without credentials. A change to the snapshot format should include coverage for both SDKs and describe how to read earlier snapshots.

## Rubrics

Contribute a JSON file in `rubrics/` with a descriptive `name`, measurable `criteria` and a `minScore` from 0 to 1. Include observable examples of full, partial and failing answers. Add the name to the built-in list in `src/files.ts`, exercise the loader in a test and describe the intended use. Keep the rubric independent of a particular model.

## Public RFCs

For changes to the trace format, scoring semantics or public interfaces, open an issue using the RFC template. Describe the affected use case, alternatives, migration path and validation plan. Maintainers summarize feedback and record an acceptance, revision request or decision to decline in the same discussion. Link accepted proposals from the implementing pull request and update the [roadmap](ROADMAP.md) when priorities change.

Contributions are made under the [MIT license](LICENSE).
