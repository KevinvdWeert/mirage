# mirage-sdk

The Mirage plugin author entrypoint. Re-exports the `mirage-core`
contracts, ships pytest fixtures, and provides a scaffolding CLI for
creating new plugin packages.

A complete plugin can be written importing only from `mirage_sdk`:
no underscore-prefixed framework internals required.

See the umbrella [`README.md`](../../README.md) and the design spec at
[current extension contract](../../docs/design/extension-contract.md).

## Install

```bash
pip install mirage-sdk
```

For test fixtures and scaffolding:

```bash
pip install "mirage-sdk[testing]"      # FakeBackend / FakeLLM
pip install "mirage-sdk[fixtures]"     # live framework-backed fixtures
```
