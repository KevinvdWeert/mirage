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
pip install mirage-sdk[testing]
pytest
```

Use ``mirage_sdk.testing.FakeBackend`` / ``FakeLLM`` / ``FakeSandbox``
to write hermetic tests that don't need a live framework.
