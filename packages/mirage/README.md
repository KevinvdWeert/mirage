# mirage

Opinionated agent framework that builds on top of `mirage-core`. Carries
the 16 agent factories, 11 middleware implementations, tools, LLM router,
sandbox HTTP client, and skill catalogs.

This package lives in the workspace under `packages/mirage/`. See the
umbrella [`README.md`](../../README.md) for the project overview,
[`docs/`](../../docs/) for architecture, and the
[extension contract](../../docs/design/extension-contract.md) for how the
packages are split.

## Install

The packages are not on PyPI. Run this from the root of a clone of this repository:

```bash
pip install ./packages/mirage-core ./packages/mirage
```

Plugin authors should depend on `mirage-sdk` instead.
