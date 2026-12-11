from __future__ import annotations

import json
import re
import tempfile
import unittest
from pathlib import Path

from build_site import build_site


def _expect_true(condition: object, message: str = "Expected condition to be true") -> None:
    if not condition:
        raise AssertionError(message)


class BuildSiteTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.output = Path(self.temp_dir.name) / "site"
        self.html = build_site(self.output).read_text(encoding="utf-8")

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_index_uses_relative_assets_and_loads_static_mode_before_app(self) -> None:
        scripts = re.findall(r'<script src="([^"]+)"', self.html)
        _expect_true(
            [src.split("?")[0] for src in scripts]
            == ["static/js/static-mode.js", "static/js/text-format.js", "static/js/app.js"],
            str(scripts),
        )
        _expect_true('href="static/css/app.css?v=' in self.html)
        _expect_true('"/static/' not in self.html, "asset URLs must be relative for GitHub Pages subpaths")

    def test_initial_state_enables_browser_import(self) -> None:
        match = re.search(r'<script id="initial-state" type="application/json">(.*?)</script>', self.html, re.DOTALL)
        _expect_true(match is not None)
        state = json.loads(match.group(1)) if match else {}
        _expect_true(state["static_mode"] is True and state["import_enabled"] is True and state["chats"] == [])
        _expect_true('id="import-button"' in self.html)

    def test_assets_are_copied(self) -> None:
        for relative in ("static/js/app.js", "static/js/static-mode.js", "static/css/app.css", ".nojekyll"):
            _expect_true((self.output / relative).exists(), relative)
        _expect_true((self.output / "static/img/chat-wallpaper-light.svg").exists())


if __name__ == "__main__":
    unittest.main()
