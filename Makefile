# Makefile for setting up Python environment with uv

# Default target
.DEFAULT_GOAL := setup

# setup python virtual environment and dependencies
setup: clean
	@echo ">>> Installing Python..."
	uv python install

	@echo ">>> Installing and upgrading dependencies..."
	uv sync --upgrade


	@echo ">>> Python version..."
	uv run python --version

clean:
	@echo ">>> Cleaning up project..."
	rm -rf .venv > /dev/null 2>&1
	rm -rf uv.lock

	find . -type d -name "__pycache__" -exec rm -rf {} +
	find . -type f -name "*.py[cod]" -delete
	rm -rf .ruff_cache

lint:
	@echo ">>> Linting with Ruff..."
	@uv run ruff check . --fix --no-cache
	@echo ">>> Type checking with ty..."
	@uv run ty check

tidy:
	# Tidy Python, shell, and JSON files
	@echo ">>> Tidying Python files..."
	@uv run ruff check --fix --extend-ignore ALL --select I001 . --no-cache
	@uv run ruff format . --no-cache
	@echo ">>> Tidying JSON files..."
	@find . -name '*.json' -print0 | xargs -0 -I {} uv run python -m json.tool --indent 4 {} {}

test:
	@echo ">>> Python tests..."
	@uv run python -m unittest
	@echo ">>> JavaScript tests (static site)..."
	@node --test tests/js/*.test.cjs

# Build the browser-only viewer (GitHub Pages) into ./_site and serve it locally
site:
	@uv run build_site.py --output _site

serve-site: site
	@echo ">>> Open http://127.0.0.1:8000"
	@uv run python -m http.server 8000 --bind 127.0.0.1 --directory _site
