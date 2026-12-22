"""requirements.txt lists every third-party package the backend imports.

Reads the source of the modules reached from `app.cli` and `app.main` by
following `app.*` imports. Nothing is imported or run. A package that only arrives as another
package's dependency does not count: it has to be listed directly.
"""

import ast
import re
import sys
from importlib.metadata import packages_distributions
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]
APP_DIR = API_DIR / "app"
REQUIREMENTS = API_DIR / "requirements.txt"
ENTRY_MODULES = ("app.cli", "app.main")
REQUIREMENT_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*")


def _normalize(name: str) -> str:
    return name.lower().replace("_", "-").replace(".", "-")


def _module_path(module: str) -> Path | None:
    """The source file of an `app.*` module, or None when it is not a module (a name in a module)."""
    relative = Path(*module.split("."))
    for candidate in (API_DIR / relative.with_suffix(".py"), API_DIR / relative / "__init__.py"):
        if candidate.is_file():
            return candidate
    return None


def _is_type_checking(test: ast.expr) -> bool:
    if isinstance(test, ast.Name):
        return test.id == "TYPE_CHECKING"
    return isinstance(test, ast.Attribute) and test.attr == "TYPE_CHECKING"


def _walk_runtime(node: ast.AST):
    """Every node under `node`, leaving out the body of `if TYPE_CHECKING:` blocks."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, ast.If) and _is_type_checking(child.test):
            for orelse in child.orelse:
                yield orelse
                yield from _walk_runtime(orelse)
            continue
        yield child
        yield from _walk_runtime(child)


def _package_of(module: str, path: Path) -> str:
    """The package a module's relative imports start from."""
    if path.name == "__init__.py":
        return module
    return module.rpartition(".")[0]


def _imported_names(module: str, path: Path) -> set[str]:
    """Absolute dotted names a module imports; `from a import b` also yields `a.b`."""
    names: set[str] = set()
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in _walk_runtime(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            base = node.module or ""
            if node.level:
                parts = _package_of(module, path).split(".")
                parts = parts[: len(parts) - (node.level - 1)]
                base = ".".join(parts + ([node.module] if node.module else []))
            names.add(base)
            names.update(f"{base}.{alias.name}" for alias in node.names)
    return names


def _parent_packages(module: str) -> list[str]:
    parts = module.split(".")
    return [".".join(parts[:i]) for i in range(1, len(parts))]


def _scan() -> tuple[set[str], set[str]]:
    """Return (app modules reached, third-party top-level import names)."""
    seen: set[str] = set()
    third_party: set[str] = set()
    pending = list(ENTRY_MODULES)
    while pending:
        module = pending.pop()
        if module in seen:
            continue
        path = _module_path(module)
        if path is None:
            continue
        seen.add(module)
        pending.extend(_parent_packages(module))
        for name in _imported_names(module, path):
            top = name.split(".")[0]
            if top == "app":
                pending.append(name)
            elif top not in sys.stdlib_module_names:
                third_party.add(top)
    return seen, third_party


def _listed_distributions() -> set[str]:
    listed: set[str] = set()
    for line in REQUIREMENTS.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or line.startswith("-"):
            continue
        match = REQUIREMENT_NAME.match(line)
        if match:
            listed.add(_normalize(match.group()))
    return listed


def test_requirements_list_every_package_the_app_imports():
    _, imported = _scan()
    distributions = packages_distributions()
    listed = _listed_distributions()

    missing: set[str] = set()
    for import_name in imported:
        candidates = {_normalize(d) for d in distributions.get(import_name, [import_name])}
        if not candidates & listed:
            missing.add(sorted(candidates)[0])

    assert not missing, (
        "api/requirements.txt does not list these packages the app imports: "
        + ", ".join(sorted(missing))
    )


def test_scan_reaches_the_app_and_finds_known_packages():
    modules, imported = _scan()
    distributions = packages_distributions()
    imported_distributions = {
        _normalize(d) for name in imported for d in distributions.get(name, [name])
    }

    assert "app.routers.live" in modules
    assert {"fastapi", "starlette", "uvicorn"} <= imported_distributions
    assert not {"claude-agent-sdk", "websockets"} & imported_distributions
