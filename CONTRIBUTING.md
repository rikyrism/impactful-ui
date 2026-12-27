# Contributing

Thank you for helping. Small, focused changes are the easiest to accept. For larger ones, open an issue first, so nobody works in vain.

## Setup

You need Node 22.18 or newer. Chrome or Chromium is needed for the browser checks.

```sh
npm install
npm test
npm run test:browser
npm run verify
```

`npm run verify` is what the checks on GitHub run. Sources are TypeScript that Node runs directly, so there is nothing to build while you work.

## What a change needs

- **A test** that fails without it. Compare formulas with a slow, obvious calculation. Never wait for real time in unit tests; use `iuiManualSource()`.
- **Your own work.** Do not copy code, text or data from other projects, and do not translate it either.
- **Documents that match.** `npm run validate` compiles every sample and looks up every name, command and flag.
- **Less motion.** Anything that moves asks `iuiMotionGuard`.
- **No new runtime dependency.**

## Style

- Public names start with `iui`, `Iui` or `IUI_`, hooks with `useIui`.
- Comments explain why, in one or two plain sentences.
- Wrong input throws an `IuiError` that says what to do.
- Nothing touches the page when a module is loaded.

A new audit rule must stay silent whenever a value is unknown. It needs samples that it finds and samples close by that it leaves alone, in `tests/craft.test.ts`.

## Commit messages

One short sentence in lower case that says what changes, without a prefix: `keep pixel images when drawing to svg`.

By sending a change you agree that it is published under the [MIT license](LICENSE).
