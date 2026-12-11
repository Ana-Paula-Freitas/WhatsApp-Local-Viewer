"""Build the static, browser-only viewer for GitHub Pages.

The static site reuses the Flask templates and assets. It renders `index.html` once with
`static_mode` enabled, so `static/js/static-mode.js` reads exported chat zips inside the browser
instead of calling the Flask API. Nothing is uploaded or stored.
"""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

from flask import render_template

from app import create_app

PROJECT_ROOT = Path(__file__).resolve().parent
STATIC_DIR = PROJECT_ROOT / "static"
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / "_site"


def static_initial_state() -> dict[str, object]:
    """Return the bootstrapped state of an empty, browser-only viewer."""
    return {
        "tab": "all",
        "selected_chat_id": None,
        "counts": {"all": 0, "groups": 0, "archived": 0},
        "chats": [],
        "messages": [],
        "next_before": None,
        "import_enabled": True,
        "static_mode": True,
    }


def render_index() -> str:
    """Render the viewer page with relative asset URLs (works under any GitHub Pages path)."""
    # The data directory is never read: the static page only renders the template.
    app = create_app({"WHATSAPP_DIR": str(PROJECT_ROOT), "TESTING": True})

    def static_asset_url(filename: str) -> str:
        version = (STATIC_DIR / filename).stat().st_mtime_ns
        return f"static/{filename}?v={version}"

    app.jinja_env.globals["static_asset_url"] = static_asset_url
    with app.test_request_context("/"):
        return render_template("index.html", initial_state=static_initial_state(), error_message="")


def build_site(output_dir: Path) -> Path:
    """Write the static site into `output_dir` (replacing it) and return the index path."""
    if output_dir.exists():
        shutil.rmtree(output_dir)
    shutil.copytree(STATIC_DIR, output_dir / "static")
    (output_dir / ".nojekyll").touch()
    index_path = output_dir / "index.html"
    index_path.write_text(render_index(), encoding="utf-8")
    return index_path


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""
    parser = argparse.ArgumentParser(description="Gera a versão estática (GitHub Pages) do visualizador.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_DIR, help="Pasta de saída (padrão: ./_site).")
    args = parser.parse_args(argv)
    index_path = build_site(args.output)
    print(f"Site gerado em {index_path.parent}")
    print(f"Para testar: uv run python -m http.server 8000 --directory {index_path.parent}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
