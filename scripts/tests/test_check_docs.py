# jois-init:docs begin
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import check_docs  # noqa: E402

DEEP = "wiki/contributing/billing/refunds.md"
LIFECYCLE = "wiki/contributing/orders/lifecycle.md"
INVOICES = "wiki/contributing/billing/invoices.md"
PAGES = ("contributing/orders/lifecycle.md", "contributing/billing/refunds.md")  # not alphabetical
SORTING_HINT = "Sorting section of wiki/Writing-The-Docs.md"
STANDARD = "Writing-The-Docs.md"
DECLARING_STANDARD = "# Writing the docs\n\n## Sorting the pages\n\nPages are sorted by audience.\n"


def _file(root, relative, text="# Title\n"):
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def _label(folder):
    return folder.replace("-", " ").capitalize()


def _tree_of(pages):
    top = {"pages": [], "dirs": {}}
    for page in pages:
        node = top
        for folder in page.split("/")[:-1]:
            node = node["dirs"].setdefault(folder, {"pages": [], "dirs": {}})
        node["pages"].append(page)
    return top


def _group_lines(node, depth):
    pad = "  " * depth
    lines = [f"{pad}- [{page}]({page})" for page in node["pages"]]
    for name, child in node["dirs"].items():
        lines.append(f"{pad}- {_label(name)}")
        lines += _group_lines(child, depth + 1)
    return lines


def _sidebar_text(pages):
    """A sorted sidebar for the pages given (relative to `wiki/`), in the order given."""
    top = _tree_of(pages)
    lines = ["# Contents", ""] + [f"- [{page}]({page})" for page in top["pages"]]
    for name, node in top["dirs"].items():
        lines += ["", f"**{_label(name)}**"] + _group_lines(node, 0)
    return "\n".join(lines) + "\n"


def _home_section(name, node, level):
    lines = [f"{'#' * level} {_label(name)}", ""] + [f"- [{page}]({page})" for page in node["pages"]] + [""]
    for child_name, child in node["dirs"].items():
        lines += _home_section(child_name, child, level + 1)
    return lines


def _home_text(pages):
    """A sorted `Home.md` for the pages given, root pages under `## About the docs`."""
    top = _tree_of(pages)
    lines = ["# Home", ""]
    for name, node in top["dirs"].items():
        lines += _home_section(name, node, 2)
    if top["pages"]:
        lines += ["## About the docs", ""] + [f"- [{page}]({page})" for page in top["pages"]]
    return "\n".join(lines) + "\n"


def _nav(root, home, sidebar):
    """Write sorted `Home.md` and `_Sidebar.md`, each linking the given pages (relative to `wiki/`).

    It also writes the standard page with its Sorting section and links it from both, so a full run
    applies the sorting checks."""
    _file(root, f"wiki/{STANDARD}", DECLARING_STANDARD)
    home = [page for page in home if page not in ("Home.md", STANDARD)] + [STANDARD]
    sidebar = [page for page in sidebar if page != STANDARD] + [STANDARD]
    _file(root, "wiki/Home.md", _home_text(home))
    _file(root, "wiki/_Sidebar.md", _sidebar_text(sidebar))


def _routing_row(page):
    """A routing-table row of the root `CLAUDE.md` that links `wiki/<page>`."""
    return f"| Topic | [{page}](wiki/{page}) |\n"


def _tree(root):
    """A minimal passing repo: pages in two contributor folders, their code file, sorted navigation."""
    _file(root, DEEP, "# Refunds\n\nSee [states](../orders/lifecycle.md#states).\nCode: `src/billing/refund.py`.\n")
    _file(root, LIFECYCLE, "# Order lifecycle\n")
    _file(root, "src/billing/refund.py", "")
    _file(root, "CLAUDE.md", "# Project\n\n" + "".join(_routing_row(page) for page in PAGES))
    _nav(root, PAGES, PAGES)
    return root


def _problems(root):
    return check_docs.check_docs(root)


def test_minimal_tree_passes(tmp_path, capsys):
    _tree(tmp_path)
    assert _problems(tmp_path) == []
    assert check_docs.main(["--root", str(tmp_path)]) == 0
    assert "docs check passed" in capsys.readouterr().out


def test_broken_link_two_folders_deep_names_page_line_and_link(tmp_path, capsys):
    _tree(tmp_path)
    _file(tmp_path, DEEP, "# Refunds\n\nSee [gone](../orders/missing.md).\n")
    assert check_docs.main(["--root", str(tmp_path)]) == 1
    assert f"{DEEP}:3: broken link '../orders/missing.md'" in capsys.readouterr().out


def test_missing_code_path_in_a_nested_page(tmp_path):
    _tree(tmp_path)
    (tmp_path / "src/billing/refund.py").unlink()
    assert f"{DEEP}:4: path 'src/billing/refund.py' does not exist" in _problems(tmp_path)


def test_git_ignored_path_and_ignore_marker_are_exempt(tmp_path):
    _tree(tmp_path)
    (tmp_path / "src/billing/refund.py").unlink()
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    _file(tmp_path, ".gitignore", "src/billing/\n")
    assert _problems(tmp_path) == []
    (tmp_path / ".gitignore").unlink()
    _file(tmp_path, DEEP, "# Refunds\n\nSee [s](../orders/lifecycle.md). `src/billing/refund.py` <!-- docs-check: ignore -->\n")
    assert _problems(tmp_path) == []


def _name_missing_path(root, inline):
    """Rewrite the deep page so that line 3 names `inline` in inline code, and start a git repo."""
    _file(root, DEEP, f"# Refunds\n\n`{inline}`\nSee [s](../orders/lifecycle.md).\n")
    subprocess.run(["git", "init", "-q", str(root)], check=True)


@pytest.mark.parametrize("inline", ["build/dist", "build/dist/"])
def test_missing_folder_ignored_by_a_folder_rule_passes(tmp_path, inline):
    _tree(tmp_path)
    _name_missing_path(tmp_path, inline)
    _file(tmp_path, ".gitignore", "dist/\n")
    assert _problems(tmp_path) == []


def test_missing_folder_that_no_rule_ignores_still_fails(tmp_path):
    _tree(tmp_path)
    _name_missing_path(tmp_path, "build/dist")
    _file(tmp_path, ".gitignore", "other/\n")
    assert f"{DEEP}:3: path 'build/dist' does not exist" in _problems(tmp_path)


def test_blank_line_in_a_crlf_gitignore_does_not_exempt_a_missing_path(tmp_path):
    _tree(tmp_path)
    _name_missing_path(tmp_path, "build/dist/")
    (tmp_path / ".gitignore").write_bytes(b"other/\r\n\r\nmore/\r\n")
    assert f"{DEEP}:3: path 'build/dist/' does not exist" in _problems(tmp_path)


@pytest.mark.parametrize("rule", [b"dist/", b"build/dist/*"])
def test_folder_rule_before_a_blank_crlf_line_still_counts(tmp_path, rule):
    # git -v reports only the last rule that matched, and the blank line comes last.
    _tree(tmp_path)
    _name_missing_path(tmp_path, "build/dist/")
    (tmp_path / ".gitignore").write_bytes(rule + b"\r\n\r\nmore/\r\n")
    assert _problems(tmp_path) == []


def test_negated_rule_does_not_count_as_ignored(tmp_path):
    _tree(tmp_path)
    _name_missing_path(tmp_path, "build/dist")
    _file(tmp_path, ".gitignore", "dist/\n!build/dist/\n")
    assert f"{DEEP}:3: path 'build/dist' does not exist" in _problems(tmp_path)

def test_dotfile_rule_does_not_exempt_a_missing_folder(tmp_path):
    _tree(tmp_path)
    _name_missing_path(tmp_path, "build/dist")
    _file(tmp_path, ".gitignore", ".*\n!.gitignore\n")
    assert f"{DEEP}:3: path 'build/dist' does not exist" in _problems(tmp_path)


def test_paths_inside_code_fences_are_not_checked(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, DEEP, "# Refunds\n\n```\n`src/none/there.py`\n```\n")
    assert _problems(tmp_path) == []


def test_orphan_nested_page_is_reported(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, INVOICES)
    _nav(tmp_path, PAGES, PAGES + ("contributing/billing/invoices.md",))
    assert _problems(tmp_path) == [
        "wiki/contributing/billing/invoices.md:1: orphan page, not linked from Home.md"
    ]


def test_root_claude_md_over_budget(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, "CLAUDE.md", "line\n" * (check_docs.ROOT_CLAUDE_LIMIT + 1))
    assert any(p.startswith("CLAUDE.md:") and "over the 200-line limit" in p for p in _problems(tmp_path))


def test_nested_claude_md_over_budget_and_within_budget(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, "src/CLAUDE.md", "line\n" * check_docs.NESTED_CLAUDE_LIMIT)
    assert _problems(tmp_path) == []
    _file(tmp_path, "src/CLAUDE.md", "line\n" * (check_docs.NESTED_CLAUDE_LIMIT + 1))
    assert any(p.startswith("src/CLAUDE.md:") and "over the 100-line limit" in p for p in _problems(tmp_path))


def test_page_linked_twice_from_the_sidebar_names_page_and_sidebar(tmp_path):
    _tree(tmp_path)
    _nav(tmp_path, PAGES, PAGES + ("contributing/orders/lifecycle.md",))
    problems = _problems(tmp_path)
    assert len(problems) == 1
    assert problems[0].startswith("wiki/_Sidebar.md:")
    assert problems[0].endswith("page 'contributing/orders/lifecycle.md' is linked more than once")


def test_page_missing_from_the_sidebar_is_reported_once(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, INVOICES)
    _nav(tmp_path, PAGES + ("contributing/billing/invoices.md",), PAGES)
    assert _problems(tmp_path) == [
        "wiki/contributing/billing/invoices.md:1: page not linked from _Sidebar.md"
    ]


def test_broken_sidebar_link_names_sidebar_line_and_link_once(tmp_path):
    _tree(tmp_path)
    _nav(tmp_path, PAGES, PAGES + ("contributing/gone.md",))
    problems = _problems(tmp_path)
    assert len(problems) == 1
    assert problems[0].startswith("wiki/_Sidebar.md:") and problems[0].endswith("broken link 'contributing/gone.md'")


def test_sidebar_linking_home_once_passes(tmp_path):
    _tree(tmp_path)
    _nav(tmp_path, PAGES, ("Home.md",) + PAGES)
    assert _problems(tmp_path) == []


def test_sidebar_linking_home_twice_fails_naming_the_sidebar_and_the_second_line(tmp_path):
    _tree(tmp_path)
    _nav(tmp_path, PAGES, ("Home.md",) + PAGES + ("Home.md",))
    problems = _problems(tmp_path)
    assert len(problems) == 1 and problems[0].startswith("wiki/_Sidebar.md:4:") and "Home.md" in problems[0]


def test_sidebar_and_home_in_one_reading_order_pass(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, INVOICES)
    order = ("contributing/orders/lifecycle.md", "contributing/billing/refunds.md", "contributing/billing/invoices.md")
    _nav(tmp_path, order, order)
    assert _problems(tmp_path) == []


def test_missing_sidebar_is_reported(tmp_path):
    _tree(tmp_path)
    (tmp_path / "wiki/_Sidebar.md").unlink()
    assert "wiki/_Sidebar.md:1: sidebar not found" in _problems(tmp_path)


def test_nested_claude_md_link_to_a_missing_wiki_page_names_file_and_line(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, "src/CLAUDE.md", "# Src\n\nSee [gone](../wiki/Missing.md).\n")
    assert _problems(tmp_path) == ["src/CLAUDE.md:3: broken wiki link '../wiki/Missing.md'"]


def test_claude_md_links_to_existing_wiki_page_and_outside_wiki_pass(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, "src/CLAUDE.md", "# Src\n\n[a](../wiki/Home.md#top) [b](../README.md) [c](https://x.dev/wiki/y.md)\n")
    assert _problems(tmp_path) == []


def test_image_file_is_not_published(tmp_path):
    _tree(tmp_path)
    (tmp_path / "wiki/contributing/billing/flow.png").write_bytes(b"\x89PNG")
    assert "wiki/contributing/billing/flow.png:1: not published, only .md files reach the wiki" in _problems(tmp_path)


def test_flat_name_collision_is_reported(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, "wiki/a-b.md")
    _file(tmp_path, "wiki/a/b.md")
    problems = _problems(tmp_path)
    assert len(problems) == 1 and "a-b.md" in problems[0] and "a/b.md" in problems[0]


PAYMENTS = "wiki/contributing/payments/overview.md"
NO_PAYMENTS_ROW = (
    "CLAUDE.md:1: topic 'contributing/payments' has no routing row "
    "(add a table row that links a page under wiki/contributing/payments/)"
)


def _tree_with_payments(root, home=True, sidebar=True):
    """`_tree` plus a `payments` topic, linked from `Home.md` and `_Sidebar.md` as asked."""
    _tree(root)
    _file(root, PAYMENTS)
    extra = ("contributing/payments/overview.md",)
    _nav(root, PAGES + extra if home else PAGES, PAGES + extra if sidebar else PAGES)
    return root


def _claude_md(root, body):
    """Write the root `CLAUDE.md` with routing rows for the two `_tree` topics, then `body`."""
    _file(root, "CLAUDE.md", "# Project\n\n" + "".join(_routing_row(page) for page in PAGES) + body)


def test_new_topic_with_no_navigation_fails_in_home_sidebar_and_routing(tmp_path):
    _tree_with_payments(tmp_path, home=False, sidebar=False)
    assert _problems(tmp_path) == [
        f"{PAYMENTS}:1: orphan page, not linked from Home.md",
        f"{PAYMENTS}:1: page not linked from _Sidebar.md",
        NO_PAYMENTS_ROW,
    ]


def test_routing_row_missing_only_names_claude_md_and_the_topic(tmp_path):
    _tree_with_payments(tmp_path)
    assert _problems(tmp_path) == [NO_PAYMENTS_ROW]


def test_routing_row_for_one_page_of_several_counts(tmp_path):
    _tree_with_payments(tmp_path)
    _file(tmp_path, "wiki/contributing/payments/refunds.md")
    both = PAGES + ("contributing/payments/overview.md", "contributing/payments/refunds.md")
    _nav(tmp_path, both, both)
    _claude_md(tmp_path, _routing_row("contributing/payments/overview.md"))
    assert _problems(tmp_path) == []


def test_routing_row_link_under_a_nested_folder_counts_for_every_topic_above_it(tmp_path):
    nested = "contributing/viewer/shared/Logic-Layer.md"
    _file(tmp_path, f"wiki/{nested}")
    _nav(tmp_path, (nested,), (nested,))
    _file(tmp_path, "CLAUDE.md", "# Project\n\n" + _routing_row(nested))
    assert check_docs.routing_topics([nested]) == ["contributing", "contributing/viewer"]
    assert _problems(tmp_path) == []


def test_user_guide_needs_one_row_however_many_areas_it_has(tmp_path):
    pages = ("user-guide/viewer/Viewer-Guide.md", "user-guide/toolkit/Toolkit-Guide.md")
    for page in pages:
        _file(tmp_path, f"wiki/{page}")
    _nav(tmp_path, pages, pages)
    _file(tmp_path, "CLAUDE.md", "# Project\n\n" + _routing_row(pages[0]))
    assert check_docs.routing_topics(list(pages)) == ["user-guide"]
    assert _problems(tmp_path) == []


@pytest.mark.parametrize("body", [
    "- [Payments](wiki/contributing/payments/overview.md)\n",
    "See [Payments](wiki/contributing/payments/overview.md) for money.\n",
    "```\n| Payments | [Payments](wiki/contributing/payments/overview.md) |\n```\n",
])
def test_mention_outside_a_table_does_not_count(tmp_path, body):
    _tree_with_payments(tmp_path)
    _claude_md(tmp_path, body)
    assert _problems(tmp_path) == [NO_PAYMENTS_ROW]


def test_pages_directly_in_wiki_have_no_topic(tmp_path):
    _file(tmp_path, "wiki/Glossary.md")
    _nav(tmp_path, ("Glossary.md",), ("Glossary.md",))
    _file(tmp_path, "CLAUDE.md", "# Project\n")
    assert _problems(tmp_path) == []


def test_no_root_claude_md_reports_no_routing_problem(tmp_path):
    _tree_with_payments(tmp_path)
    (tmp_path / "CLAUDE.md").unlink()
    assert _problems(tmp_path) == []


def test_broken_routing_link_is_reported_once_and_the_topic_counts_as_routed(tmp_path):
    _tree_with_payments(tmp_path)
    _claude_md(tmp_path, _routing_row("contributing/payments/gone.md"))
    assert _problems(tmp_path) == ["CLAUDE.md:5: broken wiki link 'wiki/contributing/payments/gone.md'"]


# The sorting checks: the tree, the sidebar grammar and the Home sections.

SORTED_PAGES = (
    "user-guide/viewer/Viewer-Guide.md",
    "contributing/setup.md",
    "contributing/viewer/shared/Logic-Layer.md",
    "Writing-The-Docs.md",
)

SORTED_SIDEBAR = """# Contents

- [Writing the docs](Writing-The-Docs.md)

**User guide**
- Viewer
  - [Viewer guide](user-guide/viewer/Viewer-Guide.md)

**Contributing**
- [Setup](contributing/setup.md)
- Viewer
  - Shared
    - [Logic layer](contributing/viewer/shared/Logic-Layer.md)
"""

SORTED_HOME = """# Home

Welcome.

## User guide

### Viewer

- [Viewer guide](user-guide/viewer/Viewer-Guide.md): how to use the viewer

## Contributing

- [Setup](contributing/setup.md): install and run

### Viewer

#### Shared

- [Logic layer](contributing/viewer/shared/Logic-Layer.md): the shared logic

## About the docs

- [Writing the docs](Writing-The-Docs.md): page kinds
"""

SORTED_ROUTING = "".join(_routing_row(page) for page in (
    "user-guide/viewer/Viewer-Guide.md", "contributing/viewer/shared/Logic-Layer.md",
))


def _sorted_wiki(root, sidebar=SORTED_SIDEBAR, home=SORTED_HOME, extra=()):
    """The sorted wiki of the spec, with `sidebar` and `home` as given and `extra` pages added."""
    for page in SORTED_PAGES + tuple(extra):
        _file(root, f"wiki/{page}")
    _file(root, f"wiki/{STANDARD}", DECLARING_STANDARD)
    _file(root, "wiki/_Sidebar.md", sidebar)
    _file(root, "wiki/Home.md", home)
    _file(root, "CLAUDE.md", "# Project\n\n" + SORTED_ROUTING)
    return root


def _sorting(root):
    return check_docs.check_sorting(root)


def _only(problems, *words):
    """The one problem, which holds every word given."""
    assert len(problems) == 1, problems
    assert all(word in problems[0] for word in words), problems[0]


def test_sorted_tree_passes(tmp_path):
    _sorted_wiki(tmp_path)
    assert _sorting(tmp_path) == []
    assert _problems(tmp_path) == []


def test_page_at_the_root_names_the_page_and_the_four_root_pages(tmp_path):
    _sorted_wiki(tmp_path)
    _file(tmp_path, "wiki/Workflow.md")
    _only(_sorting(tmp_path), "wiki/Workflow.md:1:", "directly in wiki/", "Home.md, _Sidebar.md, Glossary.md, Writing-The-Docs.md", SORTING_HINT)


def test_folder_that_is_not_an_audience_is_named(tmp_path):
    _sorted_wiki(tmp_path)
    _file(tmp_path, "wiki/viewer/Viewer-Guide.md")
    problems = _sorting(tmp_path)
    assert any("wiki/viewer/Viewer-Guide.md:1:" in p and "folder 'viewer' is not an audience folder" in p and SORTING_HINT in p for p in problems)


def test_page_four_folders_deep_is_named(tmp_path):
    problems = check_docs.check_tree(["contributing/viewer/shared/ids/Renumber.md"])
    _only(problems, "contributing/viewer/shared/ids/Renumber.md", "deeper than 3 folders", SORTING_HINT)


def test_page_three_folders_deep_passes():
    assert check_docs.check_tree(["contributing/viewer/shared/Logic-Layer.md"]) == []


def test_folder_name_not_lowercase_is_named():
    _only(check_docs.check_tree(["contributing/Backend/Data-Layer.md"]), "folder 'Backend'", SORTING_HINT)


def test_folder_name_with_a_space_or_underscore_is_refused():
    assert len(check_docs.check_tree(["contributing/data layer/A.md", "contributing/data_layer/B.md"])) == 2


def test_only_one_audience_reports_nothing_for_the_missing_folder(tmp_path):
    pages = ("user-guide/Guide.md", "Writing-The-Docs.md")
    for page in pages:
        _file(tmp_path, f"wiki/{page}")
    _nav(tmp_path, pages, pages)
    _file(tmp_path, "CLAUDE.md", "# Project\n\n" + _routing_row("user-guide/Guide.md"))
    assert not (tmp_path / "wiki/contributing").exists()
    assert _sorting(tmp_path) == []
    assert _problems(tmp_path) == []


def test_page_in_the_wrong_sidebar_group_names_line_page_and_group(tmp_path):
    sidebar = SORTED_SIDEBAR.replace("- [Setup](contributing/setup.md)\n", "").replace(
        "**User guide**\n", "**User guide**\n- [Setup](contributing/setup.md)\n")
    _sorted_wiki(tmp_path, sidebar=sidebar)
    _only(_sorting(tmp_path), "wiki/_Sidebar.md:6:", "contributing/setup.md", "group 'User guide'", "folder 'contributing'")


def test_group_label_that_differs_from_its_folder_names_label_and_folder(tmp_path):
    _sorted_wiki(tmp_path, sidebar=SORTED_SIDEBAR.replace("**Contributing**", "**Contributor docs**"))
    _only(_sorting(tmp_path), "wiki/_Sidebar.md:9:", "'Contributor docs'", "'contributing'")


def test_folder_split_into_two_groups_names_the_second_line(tmp_path):
    sidebar = SORTED_SIDEBAR + "- Viewer\n  - [Logic layer again](contributing/viewer/shared/Logic-Layer.md)\n"
    _sorted_wiki(tmp_path, sidebar=sidebar)
    problems = _sorting(tmp_path)
    assert any(p.startswith("wiki/_Sidebar.md:14:") and "'contributing/viewer' appears as a group more than once" in p for p in problems)


def test_page_after_a_subgroup_names_the_line(tmp_path):
    sidebar = SORTED_SIDEBAR.replace("- [Setup](contributing/setup.md)\n", "") + "- [Setup](contributing/setup.md)\n"
    _sorted_wiki(tmp_path, sidebar=sidebar)
    _only(_sorting(tmp_path), "wiki/_Sidebar.md:13:", "contributing/setup.md", "after a subgroup")


def test_root_page_inside_a_group_says_root_pages_belong_before_the_first_group(tmp_path):
    sidebar = SORTED_SIDEBAR.replace("- [Writing the docs](Writing-The-Docs.md)\n", "").replace(
        "- [Setup](contributing/setup.md)\n", "- [Setup](contributing/setup.md)\n- [Writing the docs](Writing-The-Docs.md)\n")
    _sorted_wiki(tmp_path, sidebar=sidebar)
    _only(_sorting(tmp_path), "Writing-The-Docs.md", "inside group 'Contributing'", "block before the first group")


def test_four_space_indentation_passes(tmp_path):
    sidebar = SORTED_SIDEBAR.replace("    - [Logic", "        - [Logic").replace("  - Shared", "    - Shared").replace("  - [Viewer", "    - [Viewer")
    assert "        - [Logic" in sidebar and "    - Shared" in sidebar
    _sorted_wiki(tmp_path, sidebar=sidebar)
    assert _sorting(tmp_path) == []


def test_title_line_is_ignored(tmp_path):
    _sorted_wiki(tmp_path, sidebar=SORTED_SIDEBAR.replace("# Contents\n\n", ""))
    assert _sorting(tmp_path) == []
    _sorted_wiki(tmp_path, sidebar=SORTED_SIDEBAR.replace("# Contents", "# Whatever the title says"))
    assert _sorting(tmp_path) == []


def test_link_item_under_the_wrong_home_heading_names_line_page_and_heading(tmp_path):
    home = SORTED_HOME.replace("- [Setup](contributing/setup.md): install and run\n", "").replace(
        "### Viewer\n\n- [Viewer guide]", "### Viewer\n\n- [Setup](contributing/setup.md): install and run\n- [Viewer guide]", 1)
    _sorted_wiki(tmp_path, home=home)
    problems = _sorting(tmp_path)
    assert any("wiki/Home.md:" in p and "contributing/setup.md" in p and "'## Contributing'" in p for p in problems)


def test_home_order_that_differs_from_the_sidebar_names_the_first_heading_out_of_order(tmp_path):
    user_guide, rest = SORTED_HOME.split("## User guide\n")[1].split("## Contributing\n")
    contributing, about = rest.split("## About the docs\n")
    home = (SORTED_HOME.split("## User guide\n")[0] + "## Contributing\n" + contributing
            + "## User guide\n" + user_guide + "## About the docs\n" + about)
    _sorted_wiki(tmp_path, home=home)
    _only(_sorting(tmp_path), "wiki/Home.md:5:", "'## Contributing'", "out of order")


def test_page_order_that_differs_from_the_sidebar_is_named(tmp_path):
    sidebar = SORTED_SIDEBAR.replace("- [Setup](contributing/setup.md)\n", "- [Setup](contributing/setup.md)\n- [Testing](contributing/testing.md)\n")
    home = SORTED_HOME.replace("- [Setup](contributing/setup.md): install and run\n",
                               "- [Testing](contributing/testing.md): tests\n- [Setup](contributing/setup.md): install and run\n")
    _sorted_wiki(tmp_path, sidebar=sidebar, home=home, extra=("contributing/testing.md",))
    _only(_sorting(tmp_path), "wiki/Home.md:", "contributing/testing.md", "out of order")


def test_about_section_with_root_pages_passes(tmp_path):
    _sorted_wiki(tmp_path)
    assert SORTED_HOME.rstrip().endswith("[Writing the docs](Writing-The-Docs.md): page kinds")
    assert _sorting(tmp_path) == []


def test_folder_page_under_a_non_folder_heading_names_the_line(tmp_path):
    home = SORTED_HOME.replace("- [Writing the docs](Writing-The-Docs.md): page kinds\n",
                               "- [Writing the docs](Writing-The-Docs.md): page kinds\n- [Setup](contributing/setup.md): install\n")
    _sorted_wiki(tmp_path, home=home)
    problems = _sorting(tmp_path)
    assert any("wiki/Home.md:" in p and "contributing/setup.md" in p and "'## Contributing'" in p for p in problems)


def test_prose_link_in_a_section_is_not_a_placement_problem(tmp_path):
    home = SORTED_HOME.replace("## Contributing\n\n", "## Contributing\n\nThe rules are in [Writing the docs](Writing-The-Docs.md).\n\n")
    _sorted_wiki(tmp_path, home=home)
    assert _sorting(tmp_path) == []


def test_empty_home_section_without_a_folder_passes(tmp_path):
    pages = ("contributing/setup.md",)
    _file(tmp_path, "wiki/contributing/setup.md")
    _file(tmp_path, "wiki/Home.md", "# Home\n\n## User guide\n\n<!-- nothing yet -->\n\n## Contributing\n\n- [Setup](contributing/setup.md)\n")
    _file(tmp_path, "wiki/_Sidebar.md", _sidebar_text(pages))
    _file(tmp_path, "CLAUDE.md", "# Project\n\n" + _routing_row(pages[0]))
    assert _sorting(tmp_path) == []
    assert _problems(tmp_path) == []


def test_empty_sidebar_group_without_a_folder_passes(tmp_path):
    _file(tmp_path, "wiki/contributing/setup.md")
    _file(tmp_path, "wiki/Home.md", "# Home\n\n## Contributing\n\n- [Setup](contributing/setup.md)\n")
    _file(tmp_path, "wiki/_Sidebar.md", "**User guide**\n\n**Contributing**\n- [Setup](contributing/setup.md)\n")
    _file(tmp_path, "CLAUDE.md", "# Project\n\n" + _routing_row("contributing/setup.md"))
    assert _sorting(tmp_path) == []


def _snapshot(root):
    return {path.relative_to(root).as_posix(): path.read_bytes() for path in sorted(root.rglob("*")) if path.is_file()}


def test_only_sorting_prints_just_the_sorting_problems_exits_1_and_writes_nothing(tmp_path, capsys):
    _sorted_wiki(tmp_path)
    _file(tmp_path, "wiki/Workflow.md")
    _file(tmp_path, "wiki/Glossary.md", "See [gone](missing.md).\n")  # broken link and orphan: not sorting problems
    (tmp_path / "CLAUDE.md").write_text("line\n" * (check_docs.ROOT_CLAUDE_LIMIT + 1) + SORTED_ROUTING, encoding="utf-8")
    before = _snapshot(tmp_path)
    assert check_docs.main(["--root", str(tmp_path), "--only", "sorting"]) == 1
    out = capsys.readouterr().out
    assert "wiki/Workflow.md:1:" in out and SORTING_HINT in out
    for other in ("broken link", "orphan", "line limit"):
        assert other not in out
    assert out.strip().endswith("sorting check failed: 1 problem(s)")
    assert _snapshot(tmp_path) == before


def test_only_sorting_on_a_sorted_tree_prints_the_one_line_pass(tmp_path, capsys):
    _sorted_wiki(tmp_path)
    _file(tmp_path, "wiki/Glossary.md", "See [gone](missing.md).\n")  # a docs problem that is not about sorting
    assert check_docs.main(["--root", str(tmp_path), "--only", "sorting"]) == 0
    assert capsys.readouterr().out == "sorting check passed\n"


def test_only_sorting_with_no_wiki_counts_as_sorted(tmp_path, capsys):
    assert check_docs.main(["--root", str(tmp_path), "--only", "sorting"]) == 0
    assert capsys.readouterr().out == "sorting check passed\n"


# The declaration: a full run applies the sorting checks only when the standard page has a Sorting section.


def _flat_wiki(root):
    """A flat wiki with no standard page, as the sample's mock repo holds."""
    _file(root, "wiki/Future-Releases.md")
    _file(root, "wiki/Home.md", "# Home\n\n- [Future releases](Future-Releases.md)\n")
    _file(root, "wiki/_Sidebar.md", "- [Future releases](Future-Releases.md)\n")
    return root


def test_flat_wiki_without_the_sorting_section_passes_a_full_run(tmp_path, capsys):
    _flat_wiki(tmp_path)
    assert not check_docs.declares_sorting(tmp_path)
    assert _problems(tmp_path) == []
    assert check_docs.main(["--root", str(tmp_path)]) == 0
    assert "docs check passed" in capsys.readouterr().out


def test_declared_wiki_reports_a_page_at_the_root_in_a_full_run(tmp_path):
    _sorted_wiki(tmp_path)
    _file(tmp_path, "wiki/Workflow.md")
    _file(tmp_path, "wiki/Home.md", SORTED_HOME + "- [Workflow](Workflow.md)\n")
    _file(tmp_path, "wiki/_Sidebar.md", SORTED_SIDEBAR + "\n- [Workflow](Workflow.md)\n")
    assert check_docs.declares_sorting(tmp_path)
    assert any("wiki/Workflow.md:1:" in p and "directly in wiki/" in p for p in _problems(tmp_path))


@pytest.mark.parametrize("heading", ["## Sorting the pages", "## sorting", "## SORTING RULES"])
def test_sorting_heading_in_any_letter_case_declares_the_standard(tmp_path, heading):
    _file(tmp_path, f"wiki/{STANDARD}", f"# Writing the docs\n\n{heading}\n")
    assert check_docs.declares_sorting(tmp_path)


@pytest.mark.parametrize("text", [
    "# Writing the docs\n\n## Page kinds\n",
    "# Writing the docs\n\n### Sorting the pages\n",
    "# Writing the docs\n\n## Sortingly\n",
    "# Writing the docs\n\n```\n## Sorting the pages\n```\n",
    "# Writing the docs\n\n<!--\n## Sorting the pages\n-->\n",
])
def test_other_headings_do_not_declare_the_standard(tmp_path, text):
    _file(tmp_path, f"wiki/{STANDARD}", text)
    assert not check_docs.declares_sorting(tmp_path)


def test_undeclared_wiki_checks_one_routing_row_per_folder_under_wiki(tmp_path):
    _file(tmp_path, "wiki/payments/overview.md")
    _file(tmp_path, "wiki/Home.md", "# Home\n\n- [Payments](payments/overview.md)\n")
    _file(tmp_path, "wiki/_Sidebar.md", "- [Payments](payments/overview.md)\n")
    _file(tmp_path, "CLAUDE.md", "# Project\n")
    assert _problems(tmp_path) == [
        "CLAUDE.md:1: topic 'payments' has no routing row (add a table row that links a page under wiki/payments/)"
    ]
    _file(tmp_path, "CLAUDE.md", "# Project\n\n" + _routing_row("payments/overview.md"))
    assert _problems(tmp_path) == []


def test_undeclared_wiki_does_not_apply_the_sorted_routing_topics(tmp_path):
    pages = ["contributing/viewer/Guide.md"]
    assert check_docs.routing_topics(pages, sorted_wiki=False) == ["contributing"]
    assert check_docs.routing_topics(pages) == ["contributing", "contributing/viewer"]


def test_only_sorting_stays_strict_on_a_flat_wiki(tmp_path, capsys):
    _flat_wiki(tmp_path)
    assert check_docs.main(["--root", str(tmp_path), "--only", "sorting"]) == 1
    out = capsys.readouterr().out
    assert "wiki/Future-Releases.md:1:" in out and SORTING_HINT in out


WORKFLOW = ".github/workflows/wiki-publish.yml"
TEMPLATE_DIR = Path(__file__).resolve().parents[2]
TEMPLATE_WORKFLOW = TEMPLATE_DIR / "workflows" / "wiki-publish.yml"

# Installed in a project, the scripts sit in the project's own scripts/ folder, so the
# template's workflows/, wiki/ and routing files are not beside them. Those tests then skip.
needs_template_folder = pytest.mark.skipif(
    not (TEMPLATE_DIR / "workflows").is_dir(),
    reason="runs only inside the template folder, which holds workflows/, wiki/ and the routing block",
)


@needs_template_folder
def test_shipped_workflow_template_passes(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, WORKFLOW, TEMPLATE_WORKFLOW.read_text(encoding="utf-8"))
    assert _problems(tmp_path) == []


def test_plain_rsync_workflow_fails_naming_the_file(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, WORKFLOW, "jobs:\n  publish:\n    steps:\n      - run: rsync -a wiki/ out/\n")
    problems = _problems(tmp_path)
    assert len(problems) == 1
    assert problems[0].startswith(f"{WORKFLOW}:1:") and "unrewritten" in problems[0]


def test_builder_named_only_in_a_comment_fails(tmp_path):
    _tree(tmp_path)
    _file(tmp_path, WORKFLOW, "# run python scripts/build_wiki.py --out dir\njobs: {}\n")
    assert any(p.startswith(f"{WORKFLOW}:") for p in _problems(tmp_path))


def test_absent_workflow_passes(tmp_path):
    _tree(tmp_path)
    assert not (tmp_path / WORKFLOW).exists()
    assert _problems(tmp_path) == []


STARTER_WIKI = TEMPLATE_DIR / "wiki"
STARTER_ROUTING = TEMPLATE_DIR / "claude-md-routing.md"


def _copy_starter(root):
    for name in ("Home.md", "_Sidebar.md", "Writing-The-Docs.md"):
        _file(root, f"wiki/{name}", (STARTER_WIKI / name).read_text(encoding="utf-8"))


@needs_template_folder
def test_starter_wiki_passes_the_checker_in_an_empty_tree(tmp_path, capsys):
    _copy_starter(tmp_path)
    assert _problems(tmp_path) == []
    assert check_docs.main(["--root", str(tmp_path)]) == 0
    assert "docs check passed" in capsys.readouterr().out


@needs_template_folder
def test_starter_wiki_with_the_standard_page_and_no_glossary_passes_the_checker(tmp_path):
    _copy_starter(tmp_path)
    _file(tmp_path, "scripts/check_docs.py", "")
    assert not (tmp_path / "wiki/Glossary.md").exists()
    assert (tmp_path / "wiki/Writing-The-Docs.md").is_file()
    assert _problems(tmp_path) == []
    assert _sorting(tmp_path) == []


@needs_template_folder
def test_starter_home_and_sidebar_link_the_standard_page_once(tmp_path):
    _copy_starter(tmp_path)
    for name in ("Home.md", "_Sidebar.md"):
        assert (tmp_path / "wiki" / name).read_text(encoding="utf-8").count("(Writing-The-Docs.md)") == 1


@needs_template_folder
def test_starter_home_has_the_audience_sections_in_order_and_about_links_the_standard_page():
    home = (STARTER_WIKI / "Home.md").read_text(encoding="utf-8")
    headings = [line for line in home.splitlines() if line.startswith("## ")]
    assert headings == ["## User guide", "## Contributing", "## About the docs"]
    about = home.split("## About the docs")[1]
    assert "(Writing-The-Docs.md)" in about
    assert "(Writing-The-Docs.md)" not in home.split("## About the docs")[0]


@needs_template_folder
def test_starter_sidebar_links_the_standard_page_before_the_two_group_lines():
    lines = (STARTER_WIKI / "_Sidebar.md").read_text(encoding="utf-8").splitlines()
    groups = [line for line in lines if line.startswith("**")]
    assert groups == ["**User guide**", "**Contributing**"]
    link = next(i for i, line in enumerate(lines) if "(Writing-The-Docs.md)" in line)
    assert link < lines.index("**User guide**") < lines.index("**Contributing**")


@needs_template_folder
def test_starter_routing_block_links_only_pages_the_starter_holds(tmp_path):
    _copy_starter(tmp_path)
    _file(tmp_path, "CLAUDE.md", STARTER_ROUTING.read_text(encoding="utf-8"))
    assert check_docs.check_claude_wiki_links(tmp_path, check_docs.claude_files(tmp_path)) == []
    assert _problems(tmp_path) == []


def test_missing_wiki_folder_fails(tmp_path, capsys):
    assert check_docs.main(["--root", str(tmp_path)]) == 1
    assert "folder not found" in capsys.readouterr().out
# jois-init:docs end
