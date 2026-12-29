# DriftWatch

Silent App & Config Snapshotter for power users. DriftWatch is a local-first Electron desktop utility for Windows and macOS (with a Linux collector fallback for development) that records what quietly changed on a machine, shows a diff timeline, and restores supported configs with a safety snapshot first.

## Features

- On-demand and scheduled snapshots of PATH/environment, startup items, installed apps/drivers/updates, audio and network devices, and watched config files
- Secret redaction for obvious token/password environment values
- Chronological timeline plus arbitrary two-snapshot comparison
- Search, category filters, and Markdown/JSON diagnostic export
- One-click rollback for watched config files and supported user-level settings, with a pre-rollback safety snapshot and elevation guidance for files such as `hosts`

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev
```

Linux is supported as a development fallback so collectors, diffs, and rollback can be exercised without a Windows or macOS host.

## Packaging

`electron-builder.yml` targets:

- Windows: NSIS installer and portable build
- macOS: DMG and ZIP

```bash
npm run package:win
npm run package:mac
```

## Data

Snapshots and settings stay on disk under the Electron user-data directory. Nothing is uploaded.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
