# Contributing to DriftWatch

Thanks for helping improve DriftWatch. By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Report bugs and suggest features

Use [GitHub Issues](https://github.com/loquetis/DriftWatch/issues):

- **Bugs:** open a bug report with the DriftWatch version, OS/platform, steps to reproduce, expected vs actual behavior, and logs or screenshots. Redact secrets before pasting environment values or config contents.
- **Features:** open a feature request describing the problem, the change you want, and any alternatives you considered.

Please do **not** open a public issue for security problems. Follow [SECURITY.md](SECURITY.md) instead.

## Development setup

DriftWatch is an Electron + TypeScript app. Windows and macOS are the primary targets; Linux is a development fallback so collectors, diffs, and rollback can be exercised without a Windows or macOS host.

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev
```

Useful extras from `package.json`:

- `npm run test:watch` — Vitest in watch mode
- `npm run preview` — preview a production build
- `npm run package:win` / `npm run package:mac` — platform installers (see the README)

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change. Keep the diff focused.
3. Run `npm run typecheck`, `npm test`, and `npm run build`.
4. Open a pull request against `main` and fill in the pull request template.

## Coding style

Match the existing TypeScript:

- `strict` mode, including unused locals and parameters
- 2-space indentation, single quotes, no semicolons
- Keep collectors, diff, and rollback logic in `src/core`; UI in `src/renderer`
