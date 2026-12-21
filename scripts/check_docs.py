# jois-init:docs begin
"""Checks that the docs under `wiki/` still match the repo.

Standard library only. The repo root is the parent of this script's folder (override with `--root`).
Exits 1 and prints one `file:line: message` per problem, else prints a one-line pass.
The same checks run for a project on any git host.

Checks:
  1. every relative `.md` link in a page resolves to a page
  2. every page is linked from `Home.md` (no orphans)
  3. every repo path in inline code exists (a git-ignored path, or a line carrying
     `docs-check: ignore`, is exempt)
  4. the root and one-level-nested `CLAUDE.md` files stay within their line limits
  5. the hand-written `_Sidebar.md` links every page except `Home.md` and itself exactly once,
     and links `Home.md` at most once
  6. a link in a `CLAUDE.md` that points under `wiki/` names an existing file
  7. no file under `wiki/` other than markdown (it would not reach the wiki)
  8. no two pages share one flat name (a GitHub wiki flattens names; the check runs on every host)
  9. a GitHub project's `.github/workflows/wiki-publish.yml`, when present, has a non-comment line that runs
     `build_wiki.py --out` (without it `.md` links reach the wiki unrewritten)
  10. every topic folder has a routing row in the root `CLAUDE.md`: a table line that links a
     page under that folder at any depth (skipped when there is no root `CLAUDE.md`). In a wiki
     that declares the sorting standard a topic folder is an audience folder that holds a page
     and each folder directly under `contributing/` that holds a page. In any other wiki it is
     each folder directly under `wiki/`
  11. the tree: only `Home.md`, `_Sidebar.md`, `Glossary.md` and `Writing-The-Docs.md` sit directly in
     `wiki/`, level-1 folders are `user-guide` or `contributing`, no page is deeper than three
     folders and folder names are lowercase words joined by `-`
  12. `_Sidebar.md` mirrors the folders: a root block, bold level-1 groups, link-less bullets as deeper
     groups, each page in the group of its folder before the subgroups, one group per folder
  13. `Home.md`'s `##` to `####` headings mirror the folders and the sidebar order, and each link
     item sits under the heading of its page's folder
  Checks 10 (in its sorted form) to 13 are the sorting checks. A full run applies them only when
  `wiki/Writing-The-Docs.md` has a `##` heading that starts with `Sorting` (any letter case), so a
  flat wiki that never adopted the standard passes as before and is checked for check 10 in its
  plain form. `--only sorting` ignores that declaration: it runs just the sorting checks, writes
  nothing and exits 1 when any fails (a project with no `wiki/` has none).
"""

from __future__ import annotations

import argparse
import posixpath
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build_wiki  # noqa: E402

IGNORE_MARKER = "docs-check: ignore"
ROOT_CLAUDE_LIMIT = 200  # lines
NESTED_CLAUDE_LIMIT = 100  # lines
INLINE_CODE_RE = re.compile(r"`([^`\n]+)`")
# Looks like a repo path: two or more segments separated by `/`, no spaces or glob/template characters.
PATH_RE = re.compile(r"^(?:\./)?[\w.@-]+(?:/[\w.@-]+)+/?$")
URL_LIKE = ("http://", "https://", "//")
WORKFLOW_FILE = ".github/workflows/wiki-publish.yml"
WORKFLOW_BUILDER_WORDS = ("build_wiki.py", "--out")
# A made-up file name, asked about inside a missing folder to learn whether a rule ignores the folder.
# It has no leading dot, so a `.*` rule for dotfiles does not match it.
IGNORE_PROBE = "docs-check-probe"
# The sorting rules (see the Sorting section of `wiki/Writing-The-Docs.md`).
ROOT_PAGES = ("Home.md", "_Sidebar.md", "Glossary.md", "Writing-The-Docs.md")
CONTRIBUTING = "contributing"
AUDIENCES = ("user-guide", CONTRIBUTING)
MAX_FOLDER_DEPTH = 3
FOLDER_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
SORTING_HINT = "see the Sorting section of wiki/Writing-The-Docs.md"
ONLY_SORTING = "sorting"
COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
BOLD_LINE_RE = re.compile(r"^\*\*(.+?)\*\*$")
BULLET_RE = re.compile(r"^(\s*)[-*+]\s+(.*\S)\s*$")
LIST_ITEM_RE = re.compile(r"^\s*[-*+]\s")
HEADING_RE = re.compile(r"^(#{2,4})\s+(.+?)\s*$")
STANDARD_PAGE = "Writing-The-Docs.md"
SORTING_HEADING_RE = re.compile(r"^##\s+sorting\b", re.IGNORECASE)


def _lines_outside_fences(text: str) -> list[tuple[int, str]]:
    """`(line number, line)` for every line that is not inside a fenced code block."""
    result, in_fence = [], False
    for number, line in enumerate(text.split("\n"), start=1):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
        elif not in_fence:
            result.append((number, line))
    return result


def is_git_ignored(root: Path, path: str) -> bool:
    """True when a `.gitignore` rule ignores `path`. A folder that is not a git repo ignores nothing.

    Git applies a rule that ends in `/` (a folder rule) only to a path it knows is a folder, and for
    a missing path it decides from the text alone. So two spellings go to one
    `git check-ignore -v -z --stdin` call: the path without a trailing `/`, for file rules, and a
    made-up child of it, which a folder rule or a `folder/*` rule covers. Neither ends in `/`,
    because in a CRLF checkout git reads a blank `.gitignore` line as an empty pattern that matches
    any missing path ending in `/`, and `-v` shows only the last rule that matched, so it would hide
    the real one. A match counts only when its pattern is non-empty and does not start with `!`,
    because a `!` rule un-ignores the path.
    """
    bare = path.rstrip("/")
    spellings = [bare, f"{bare}/{IGNORE_PROBE}"]
    try:
        done = subprocess.run(
            ["git", "-C", str(root), "check-ignore", "-v", "-z", "--stdin"],
            input="".join(f"{spelling}\0" for spelling in spellings).encode("utf-8"),
            capture_output=True, check=False,
        )
    except OSError:
        return False
    # Exit code 1 means no match, so read stdout whatever the code is. Each match is four
    # NUL-terminated fields: source, line number, pattern, path.
    fields = done.stdout.decode("utf-8", errors="replace").split("\0")
    patterns = fields[2::4]
    return any(pattern and not pattern.startswith("!") for pattern in patterns)


def check_links(wiki: Path, pages: list[str]) -> list[str]:
    problems, known = [], set(pages)
    for page in pages:
        text = (wiki / page).read_text(encoding="utf-8")
        for number, line in _lines_outside_fences(text):
            for match in build_wiki.LINK_RE.finditer(line):
                resolved = build_wiki.resolve_link(page, match.group(2))
                if resolved is not None and resolved[0] not in known:
                    problems.append(f"{_wiki_rel(page)}:{number}: broken link '{match.group(2)}'")
    return problems


def _linked_pages(wiki: Path, nav_page: str) -> set[str]:
    path = wiki / nav_page
    if not path.is_file():
        return set()
    linked = set()
    for match in build_wiki.LINK_RE.finditer(path.read_text(encoding="utf-8")):
        resolved = build_wiki.resolve_link(nav_page, match.group(2))
        if resolved is not None:
            linked.add(resolved[0])
    return linked


def check_orphans(wiki: Path, pages: list[str]) -> list[str]:
    linked = _linked_pages(wiki, build_wiki.HOME)
    return [
        f"{_wiki_rel(page)}:1: orphan page, not linked from {build_wiki.HOME}"
        for page in pages
        if page not in build_wiki.NAV_PAGES and page not in linked
    ]


def check_paths(root: Path, files: list[Path]) -> list[str]:
    """Inline-code repo paths that do not exist, for each markdown file in `files`."""
    problems = []
    for file in files:
        text = file.read_text(encoding="utf-8")
        for number, line in _lines_outside_fences(text):
            if IGNORE_MARKER in line:
                continue
            for span in INLINE_CODE_RE.findall(line):
                if not PATH_RE.match(span) or span.startswith(URL_LIKE):
                    continue
                target = span.removeprefix("./")
                if (root / target).exists() or is_git_ignored(root, target):
                    continue
                problems.append(f"{file.relative_to(root).as_posix()}:{number}: path '{span}' does not exist")
    return problems


def claude_files(root: Path) -> list[Path]:
    """The root `CLAUDE.md` and the ones one folder down (hidden folders are skipped)."""
    nested = [p for p in sorted(root.glob("*/CLAUDE.md")) if not p.parent.name.startswith(".")]
    return ([root / "CLAUDE.md"] if (root / "CLAUDE.md").is_file() else []) + nested


def check_claude_sizes(root: Path, files: list[Path]) -> list[str]:
    problems = []
    for file in files:
        limit = ROOT_CLAUDE_LIMIT if file.parent == root else NESTED_CLAUDE_LIMIT
        count = len(file.read_text(encoding="utf-8").splitlines())
        if count > limit:
            problems.append(f"{file.relative_to(root).as_posix()}:{limit + 1}: {count} lines, over the {limit}-line limit")
    return problems


def check_sidebar(wiki: Path, pages: list[str]) -> list[str]:
    """The sidebar links every page but `Home.md` and itself once, and links `Home.md` at most once.

    A link that does not resolve is left to `check_links`, so it is reported once.
    """
    sidebar = wiki / build_wiki.SIDEBAR
    if not sidebar.is_file():
        return [f"{_wiki_rel(build_wiki.SIDEBAR)}:1: sidebar not found"]
    problems, seen, home_linked = [], set(), False
    for number, line in _lines_outside_fences(sidebar.read_text(encoding="utf-8")):
        for match in build_wiki.LINK_RE.finditer(line):
            resolved = build_wiki.resolve_link(build_wiki.SIDEBAR, match.group(2))
            if resolved is None or resolved[0] not in pages:
                continue
            target = resolved[0]
            if target == build_wiki.HOME:
                if home_linked:
                    problems.append(f"{_wiki_rel(build_wiki.SIDEBAR)}:{number}: sidebar links {build_wiki.HOME} more than once")
                home_linked = True
            elif target in seen:
                problems.append(f"{_wiki_rel(build_wiki.SIDEBAR)}:{number}: page '{target}' is linked more than once")
            seen.add(target)
    problems += [
        f"{_wiki_rel(page)}:1: page not linked from {build_wiki.SIDEBAR}"
        for page in pages
        if page not in build_wiki.NAV_PAGES and page not in seen
    ]
    return problems


def check_claude_wiki_links(root: Path, files: list[Path]) -> list[str]:
    """Links in a `CLAUDE.md` that point under `wiki/` must name a file that exists."""
    problems, prefix = [], build_wiki.WIKI_DIR.as_posix() + "/"
    for file in files:
        folder = file.parent.relative_to(root).as_posix()
        for number, line in _lines_outside_fences(file.read_text(encoding="utf-8")):
            for match in build_wiki.LINK_RE.finditer(line):
                link = match.group(2)
                if build_wiki.SCHEME_RE.match(link) or link.startswith(("#", "/")):
                    continue
                target = posixpath.normpath(posixpath.join(folder, build_wiki.split_link(link)[0]))
                if target.startswith(prefix) and not (root / target).is_file():
                    problems.append(f"{file.relative_to(root).as_posix()}:{number}: broken wiki link '{link}'")
    return problems


def declares_sorting(root: Path) -> bool:
    """True when `wiki/Writing-The-Docs.md` has a `##` heading that starts with `Sorting`, in any
    letter case. That heading is how a wiki declares the sorted standard."""
    page = root / build_wiki.WIKI_DIR / STANDARD_PAGE
    if not page.is_file():
        return False
    text = page.read_text(encoding="utf-8")
    return any(SORTING_HEADING_RE.match(line) for _, line in _content_lines(text))


def routing_topics(pages: list[str], sorted_wiki: bool = True) -> list[str]:
    """The topic folders that need a routing row. In a sorted wiki: each audience folder that holds
    a page at any depth, and each folder directly under `contributing/` that does. Otherwise: each
    folder directly under `wiki/`."""
    topics = set()
    for page in pages:
        folders = page.split("/")[:-1]
        if not folders:
            continue
        if not sorted_wiki:
            topics.add(folders[0])
            continue
        if folders[0] not in AUDIENCES:
            continue
        topics.add(folders[0])
        if folders[0] == CONTRIBUTING and len(folders) > 1:
            topics.add(f"{CONTRIBUTING}/{folders[1]}")
    return sorted(topics)


def check_routing(root: Path, pages: list[str], sorted_wiki: bool = True) -> list[str]:
    """Every topic folder (see `routing_topics`) has a routing row in the root `CLAUDE.md`.

    A routing row is a table line that links a page under `wiki/<topic>/`, at any depth. A target
    that does not exist is left to `check_claude_wiki_links`, so it is reported once.
    """
    claude = root / "CLAUDE.md"
    if not claude.is_file():
        return []
    topics = routing_topics(pages, sorted_wiki)
    wiki_prefix = build_wiki.WIKI_DIR.as_posix() + "/"
    routed = set()
    for _, line in _lines_outside_fences(claude.read_text(encoding="utf-8")):
        if not line.strip().startswith("|"):
            continue
        for match in build_wiki.LINK_RE.finditer(line):
            link = match.group(2)
            if build_wiki.SCHEME_RE.match(link) or link.startswith(("#", "/")):
                continue
            target = posixpath.normpath(build_wiki.split_link(link)[0])
            for topic in topics:
                if target.startswith(f"{wiki_prefix}{topic}/"):
                    routed.add(topic)
    return [
        f"CLAUDE.md:1: topic '{topic}' has no routing row (add a table row that links a page under {wiki_prefix}{topic}/)"
        for topic in topics
        if topic not in routed
    ]


def _folders(pages: list[str]) -> set[str]:
    """Every folder that holds a page, directly or below, as a posix path relative to `wiki/`."""
    folders = set()
    for page in pages:
        parts = page.split("/")[:-1]
        folders.update("/".join(parts[:count]) for count in range(1, len(parts) + 1))
    return folders


def _content_lines(text: str) -> list[tuple[int, str]]:
    """`_lines_outside_fences` with HTML comments blanked out (their line numbers are kept)."""
    blanked = COMMENT_RE.sub(lambda match: "\n" * match.group().count("\n"), text)
    return _lines_outside_fences(blanked)


def _label_folder(label: str) -> str:
    """The folder name a label stands for: letter case ignored, a space read as `-`."""
    return re.sub(r"\s+", "-", label.strip().strip("*").strip().lower())


def _join(parent: str, name: str) -> str:
    return f"{parent}/{name}" if parent else name


def _heading_for(folder: str) -> str:
    """The Home heading a folder's pages belong under, such as `### Viewer`."""
    name = posixpath.basename(folder).replace("-", " ").capitalize()
    return f"{'#' * (folder.count('/') + 2)} {name}"


def check_tree(pages: list[str]) -> list[str]:
    """The tree rules for page paths relative to `wiki/`: only the four root pages sit directly in
    `wiki/`, level-1 folders are audience folders, no page is deeper than three folders and every
    folder name is lowercase words joined by `-`. Importable on its own by the migration script."""
    problems, reported = [], set()
    for page in sorted(pages):
        folders = page.split("/")[:-1]
        where = f"{_wiki_rel(page)}:1"
        if not folders:
            if page not in ROOT_PAGES:
                problems.append(
                    f"{where}: page '{page}' sits directly in wiki/, only {', '.join(ROOT_PAGES)} may ({SORTING_HINT})"
                )
            continue
        if folders[0] not in AUDIENCES and folders[0] not in reported:
            reported.add(folders[0])
            problems.append(
                f"{where}: folder '{folders[0]}' is not an audience folder, only {' and '.join(AUDIENCES)} may sit directly in wiki/ ({SORTING_HINT})"
            )
        if len(folders) > MAX_FOLDER_DEPTH:
            problems.append(f"{where}: page '{page}' is deeper than {MAX_FOLDER_DEPTH} folders ({SORTING_HINT})")
        for count in range(2, len(folders) + 1):
            folder = "/".join(folders[:count])
            if folder not in reported and not FOLDER_NAME_RE.match(folders[count - 1]):
                reported.add(folder)
                problems.append(
                    f"{where}: folder '{folders[count - 1]}' ({folder}) is not lowercase words joined by '-' ({SORTING_HINT})"
                )
    return problems


@dataclass
class _Group:
    label: str
    line: int
    path: str
    indent: int
    parent: "_Group | None"
    matched: bool
    pages: list[str] = field(default_factory=list)
    items: int = 0
    has_subgroup: bool = False


def _new_group(label: str, line: int, indent: int, parent: "_Group | None", folders: set[str]) -> _Group:
    label = label.strip().strip("*").strip()
    path = _join(parent.path if parent else "", _label_folder(label))
    matched = (parent is None or parent.matched) and path in folders
    return _Group(label, line, path, indent, parent, matched)


def analyze_sidebar(text: str, pages: list[str]) -> tuple[list[str], list[tuple[str, list[str]]]]:
    """Check `_Sidebar.md` text against the grammar, for page paths relative to `wiki/`.

    Returns the problems and the outline: `(folder, direct pages)` for each folder group in
    the order it first appears. Importable on its own by the migration script.
    """
    folders, known = _folders(pages), set(pages)
    found: list[tuple[int, str]] = []
    groups: list[_Group] = []
    stack: list[_Group] = []
    for number, line in _content_lines(text):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        bold = BOLD_LINE_RE.match(stripped)
        if bold:
            group = _new_group(bold.group(1), number, -1, None, folders)
            groups.append(group)
            stack = [group]
            continue
        bullet = BULLET_RE.match(line.expandtabs(4))
        if not bullet:
            continue
        indent, body = len(bullet.group(1)), bullet.group(2)
        while stack and stack[-1].indent >= indent:
            stack.pop()
        parent = stack[-1] if stack else None
        link = build_wiki.LINK_RE.search(body)
        if link is None:
            if parent is None:
                found.append((number, f"group '{body}' sits outside a level-1 group (start the group with a bold line, {SORTING_HINT})"))
                continue
            parent.has_subgroup = True
            group = _new_group(body, number, indent, parent, folders)
            groups.append(group)
            stack.append(group)
            continue
        resolved = build_wiki.resolve_link(build_wiki.SIDEBAR, link.group(2))
        if resolved is None or resolved[0] not in known:
            continue
        page = resolved[0]
        folder = posixpath.dirname(page)
        if parent is None:
            if page not in ROOT_PAGES:
                found.append((number, f"page '{page}' sits before the first group, it belongs in the group of folder '{folder}' ({SORTING_HINT})"))
            continue
        node = parent
        while node:
            node.items += 1
            node = node.parent
        if page in ROOT_PAGES:
            found.append((number, f"root page '{page}' sits inside group '{parent.label}', root pages belong in the block before the first group ({SORTING_HINT})"))
        elif parent.has_subgroup and folder == parent.path:
            found.append((number, f"page '{page}' comes after a subgroup of '{parent.label}', direct pages go before the subgroups ({SORTING_HINT})"))
        elif parent.matched and folder != parent.path:
            found.append((number, f"page '{page}' is linked under group '{parent.label}' but belongs in the group of folder '{folder}' ({SORTING_HINT})"))
        elif parent.matched:
            parent.pages.append(page)
    outline: list[tuple[str, list[str]]] = []
    seen: dict[str, int] = {}
    matched_paths = {group.path for group in groups if group.matched}
    for group in groups:
        if group.matched:
            if group.path in seen:
                found.append((group.line, f"folder '{group.path}' appears as a group more than once, first at line {seen[group.path]} ({SORTING_HINT})"))
                continue
            seen[group.path] = group.line
            outline.append((group.path, group.pages))
        elif group.items and (group.parent is None or group.parent.matched):
            parent_path = group.parent.path if group.parent else ""
            siblings = sorted(
                folder for folder in folders
                if posixpath.dirname(folder) == parent_path and folder not in matched_paths
            )
            expected = f"expected folder {', '.join(repr(f) for f in siblings)}" if siblings else "no such folder"
            found.append((group.line, f"group label '{group.label}' matches no folder, {expected} ({SORTING_HINT})"))
    sidebar = _wiki_rel(build_wiki.SIDEBAR)
    return [f"{sidebar}:{number}: {message}" for number, message in sorted(found)], outline


def analyze_home(text: str, pages: list[str], outline: list[tuple[str, list[str]]]) -> list[str]:
    """Check `Home.md` text against the sidebar's `outline` (from `analyze_sidebar`)."""
    folders, known = _folders(pages), set(pages)
    found: list[tuple[int, str]] = []
    stack: list[str | None] = []
    sections: list[tuple[str, int]] = []
    home_pages: dict[str, list[tuple[int, str]]] = {}
    current: str | None = None
    in_section = False
    for number, line in _content_lines(text):
        heading = HEADING_RE.match(line)
        if heading:
            level = len(heading.group(1)) - 1
            stack += [None] * (level - 1 - len(stack))
            del stack[level - 1:]
            parent = stack[level - 2] if level > 1 else ""
            current = None
            if parent is not None:
                candidate = _join(parent, _label_folder(heading.group(2)))
                current = candidate if candidate in folders else None
            stack.append(current)
            in_section = True
            if current is None:
                continue
            if current in home_pages:
                found.append((number, f"heading '{heading.group(0).strip()}' appears more than once ({SORTING_HINT})"))
            else:
                sections.append((current, number))
                home_pages[current] = []
            continue
        link = build_wiki.LINK_RE.search(line)
        if not in_section or link is None or not LIST_ITEM_RE.match(line):
            continue
        resolved = build_wiki.resolve_link(build_wiki.HOME, link.group(2))
        if resolved is None or resolved[0] not in known:
            continue
        page = resolved[0]
        folder = posixpath.dirname(page)
        if current is not None and folder == current:
            home_pages[current].append((number, page))
        elif folder == "" and current is None:
            continue
        elif folder == "":
            found.append((number, f"root page '{page}' sits under a folder heading, it belongs under a heading that is no folder, such as '## About the docs' ({SORTING_HINT})"))
        else:
            found.append((number, f"page '{page}' sits under the wrong heading, it belongs under '{_heading_for(folder)}' ({SORTING_HINT})"))
    sidebar_order = [path for path, _ in outline]
    home_order = [path for path, _ in sections]
    common = set(sidebar_order) & set(home_order)
    expected_order = [path for path in sidebar_order if path in common]
    actual_order = [path for path in home_order if path in common]
    lines = dict(sections)
    for expected, actual in zip(expected_order, actual_order):
        if expected != actual:
            found.append((lines[actual], f"heading '{_heading_for(actual)}' is out of order, the sidebar lists '{expected}' here ({SORTING_HINT})"))
            break
    sidebar_pages = dict(outline)
    for path in expected_order:
        shared = set(sidebar_pages[path])
        home_items = [(number, page) for number, page in home_pages[path] if page in shared]
        expected_pages = [page for page in sidebar_pages[path] if page in {p for _, p in home_items}]
        for (number, page), expected in zip(home_items, expected_pages):
            if page != expected:
                found.append((number, f"page '{page}' is out of order, the sidebar lists '{expected}' here ({SORTING_HINT})"))
                break
    home = _wiki_rel(build_wiki.HOME)
    return [f"{home}:{number}: {message}" for number, message in sorted(found)]


def check_navigation_sorting(wiki: Path, pages: list[str]) -> list[str]:
    """The sidebar grammar and the Home sections. A missing file is left to the other checks."""
    sidebar, home = wiki / build_wiki.SIDEBAR, wiki / build_wiki.HOME
    problems, outline = [], []
    if sidebar.is_file():
        problems, outline = analyze_sidebar(sidebar.read_text(encoding="utf-8"), pages)
    if home.is_file():
        problems += analyze_home(home.read_text(encoding="utf-8"), pages, outline)
    return problems


def check_sorting(root: Path) -> list[str]:
    """Every sorting problem (tree, sidebar, Home and routing rows). Read-only. A project with no
    `wiki/` has none. It does not look at the declaration: `--only sorting` and the migration
    need the strict answer."""
    wiki = root / build_wiki.WIKI_DIR
    if not wiki.is_dir():
        return []
    pages = build_wiki.list_pages(wiki)
    return check_tree(pages) + check_navigation_sorting(wiki, pages) + check_routing(root, pages)


def check_not_published(wiki: Path) -> list[str]:
    return [
        f"{_wiki_rel(path.relative_to(wiki).as_posix())}:1: not published, only .md files reach the wiki"
        for path in sorted(wiki.rglob("*"))
        if path.is_file() and path.suffix != ".md" and not path.name.startswith(".")
    ]


def check_publish_workflow(root: Path) -> list[str]:
    """The publish workflow must run the builder, or `.md` links reach the wiki unrewritten."""
    path = root / WORKFLOW_FILE
    if not path.is_file():
        return []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.lstrip().startswith("#") and all(word in line for word in WORKFLOW_BUILDER_WORDS):
            return []
    return [
        f"{WORKFLOW_FILE}:1: no step runs `build_wiki.py --out`, so `.md` links would reach the wiki unrewritten"
    ]


def check_docs(root: Path) -> list[str]:
    wiki = root / build_wiki.WIKI_DIR
    if not wiki.is_dir():
        return [f"{build_wiki.WIKI_DIR.as_posix()}: folder not found under {root}"]
    pages = build_wiki.list_pages(wiki)
    try:
        build_wiki.check_names(pages)
    except build_wiki.WikiError as err:
        return [f"{build_wiki.WIKI_DIR.as_posix()}: {err}"]
    claude = claude_files(root)
    return (
        check_links(wiki, pages)
        + check_orphans(wiki, pages)
        + check_paths(root, [wiki / p for p in pages] + claude)
        + check_claude_sizes(root, claude)
        + check_sidebar(wiki, pages)
        + check_claude_wiki_links(root, claude)
        + (check_sorting(root) if declares_sorting(root) else check_routing(root, pages, sorted_wiki=False))
        + check_not_published(wiki)
        + check_publish_workflow(root)
    )


def _wiki_rel(page: str) -> str:
    return f"{build_wiki.WIKI_DIR.as_posix()}/{page}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check wiki/ against the repo.")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent,
                        help="the repo root (default: the parent of this script's folder)")
    parser.add_argument("--only", choices=[ONLY_SORTING],
                        help="run only the sorting checks (tree, sidebar, Home, routing rows), "
                             "whether or not wiki/Writing-The-Docs.md declares a Sorting section")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    problems = check_sorting(root) if args.only == ONLY_SORTING else check_docs(root)
    label = ONLY_SORTING if args.only == ONLY_SORTING else "docs"
    if problems:
        print("\n".join(problems))
        print(f"\n{label} check failed: {len(problems)} problem(s)")
        return 1
    print(f"{label} check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
# jois-init:docs end
