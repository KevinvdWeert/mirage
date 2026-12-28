"""Unit tests for mirage_core.utils.config"""

from mirage_core.utils.config import MirageConfig, load_config


class TestMirageConfig:
    def test_default_values(self):
        config = MirageConfig()
        assert config.debug is False

    def test_llm_defaults(self):
        config = MirageConfig()
        assert config.llm.proxy_url == "http://localhost:4000"
        assert config.llm.proxy_api_key == "sk-mirage-master"

    def test_env_override(self, monkeypatch):
        monkeypatch.setenv("MIRAGE_DEBUG", "true")
        config = MirageConfig()
        assert config.debug is True


class TestLoadConfig:
    def test_returns_defaults(self):
        config = load_config()
        assert config.llm.proxy_url == "http://localhost:4000"
