# mirage-sdk

The Mirage plugin author entrypoint. Re-exports the `mirage-core`
contracts, ships pytest fixtures, and provides a scaffolding CLI for
creating new plugin packages.

A complete plugin can be written importing only from `mirage_sdk`:
no underscore-prefixed framework internals required.

See the umbrella [`README.md`](../../README.md) and the design spec at
[current extension contract](../../docs/design/extension-contract.md).

## Install

The packages are not on PyPI. Run this from the root of a clone of this repository:

```bash
pip install ./packages/mirage-core ./packages/mirage-sdk
```

For test fixtures and scaffolding:

```bash
pip install ./packages/mirage-core "./packages/mirage-sdk[testing]"      # FakeBackend / FakeLLM
pip install ./packages/mirage-core ./packages/mirage "./packages/mirage-sdk[fixtures]"     # live framework-backed fixtures
```
