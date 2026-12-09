"""Every module logs through the event helper, on a logger named after the module.

Scans every module under app/ and fails on
- `logging.getLogger` given a string literal (use `logging.getLogger(__name__)`), and
- a direct `.debug/.info/.warning/.error/.exception/.critical/.log` call on `logging` or on a name bound from
  `getLogger(...)` (use `log_event`).

`getLogger()` with no argument is the root logger and is allowed. Only `core/log_context.py`, which defines the
helper and calls `logger.log`, is exempt. There is no other exception.
"""

from __future__ import annotations

import ast
from pathlib import Path
from typing import Optional

APP_DIR = Path(__file__).resolve().parents[1] / "app"

EXEMPT = {"core/log_context.py"}

LOG_METHODS = {"debug", "info", "warning", "error", "exception", "critical", "log"}


def _is_get_logger(node: ast.AST) -> bool:
    if not isinstance(node, ast.Call):
        return False
    func = node.func
    return (isinstance(func, ast.Attribute) and func.attr == "getLogger" and ast.unparse(func.value) == "logging") or (
        isinstance(func, ast.Name) and func.id == "getLogger"
    )


def _logger_argument(call: ast.Call) -> Optional[ast.expr]:
    if call.args:
        return call.args[0]
    return next((keyword.value for keyword in call.keywords if keyword.arg == "name"), None)


def _bound_logger_names(tree: ast.AST) -> set[str]:
    """Names (`log`, `self._log`) assigned the result of `getLogger(...)` anywhere in the module."""
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and _is_get_logger(node.value):
            names.update(ast.unparse(target) for target in node.targets)
        elif isinstance(node, ast.AnnAssign) and node.value is not None and _is_get_logger(node.value):
            names.add(ast.unparse(node.target))
    return names


def module_violations(path: Path) -> list[str]:
    """One `line N: ...` text per violation in the module at `path`."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    bound = _bound_logger_names(tree)
    found = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if _is_get_logger(node):
            argument = _logger_argument(node)
            if isinstance(argument, ast.Constant) and isinstance(argument.value, str):
                found.append(f"line {node.lineno}: getLogger({argument.value!r}) names the logger by a string literal")
        elif isinstance(node.func, ast.Attribute) and node.func.attr in LOG_METHODS:
            target = node.func.value
            if ast.unparse(target) == "logging" or ast.unparse(target) in bound or _is_get_logger(target):
                found.append(f"line {node.lineno}: {ast.unparse(node.func)}() bypasses log_event")
    return found


def convention_problems(app_dir: Path = APP_DIR) -> list[str]:
    """Every breach of the convention under `app_dir`, as readable lines. Empty when the code follows it."""
    problems = []
    for path in sorted(app_dir.rglob("*.py")):
        where = path.relative_to(app_dir).as_posix()
        if where in EXEMPT:
            continue
        problems.extend(f"{where} {violation}" for violation in module_violations(path))
    return problems


def test_the_backend_follows_the_logging_convention():
    assert convention_problems() == []


def _app_with(tmp_path: Path, source: str, name: str = "services/mock_module.py") -> Path:
    app_dir = tmp_path / "app"
    module = app_dir / name
    module.parent.mkdir(parents=True)
    module.write_text(source, encoding="utf-8")
    return app_dir


def test_a_string_literal_logger_name_is_a_problem(tmp_path):
    app_dir = _app_with(tmp_path, 'import logging\nlog = logging.getLogger("ledger")\n')

    problems = convention_problems(app_dir)

    assert len(problems) == 1 and "string literal" in problems[0]


def test_a_direct_call_on_logging_is_a_problem(tmp_path):
    app_dir = _app_with(tmp_path, 'import logging\nlogging.warning("x")\n')

    assert len(convention_problems(app_dir)) == 1


def test_a_direct_call_on_a_bound_logger_is_a_problem_whatever_its_name(tmp_path):
    source = "import logging\nlog = logging.getLogger(__name__)\nlogger = logging.getLogger(__name__)\n_log = logging.getLogger()\n"
    source += 'log.info("a")\nlogger.error("b")\n_log.exception("c")\nlog.log(10, "d")\n'
    app_dir = _app_with(tmp_path, source)

    assert len(convention_problems(app_dir)) == 4


def test_the_event_helper_and_a_root_logger_are_allowed(tmp_path):
    source = "import logging\nfrom app.core.log_context import log_event\n"
    source += 'log = logging.getLogger(__name__)\nroot = logging.getLogger()\nroot.setLevel(10)\nlog_event(log, 20, "a.b", "m")\n'
    app_dir = _app_with(tmp_path, source)

    assert convention_problems(app_dir) == []


def test_the_log_context_module_is_exempt(tmp_path):
    app_dir = _app_with(tmp_path, 'import logging\nlogging.warning("x")\n', name="core/log_context.py")

    assert convention_problems(app_dir) == []
