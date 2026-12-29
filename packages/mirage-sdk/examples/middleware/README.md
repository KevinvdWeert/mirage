# mirage-example-middleware

A Mirage plugin (middleware) scaffolded by ``mirage-sdk plugin new``.

## Build + install

```bash
uv build
pip install dist/*.whl
```

After install, the framework's plugin loader discovers this contribution
via the ``mirage.middleware`` entry-point group.

## Test

```bash
# from the root of a clone; the packages are not on PyPI
pip install ./packages/mirage-core "./packages/mirage-sdk[testing]"
pytest
```

Use ``mirage_sdk.testing.FakeBackend`` / ``FakeLLM`` / ``FakeSandbox``
to write hermetic tests that don't need a live framework.
