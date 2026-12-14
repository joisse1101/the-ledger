from app.domain.start_targets import (
    RepoFacts,
    RepoGroup,
    StartTarget,
    build_targets,
    find_target,
    group_projects,
    path_key,
    target_id,
    worktree_name,
)

FOLDERS = [".claude/worktrees", "trees"]
APP = "C:\\Work\\App"
FIX = "C:\\Work\\App\\trees\\fix"


def _repo(root, *, listed=True, exists=True, worktrees=(), folded=()):
    return RepoFacts(RepoGroup(root, listed, tuple(folded)), exists, tuple(worktrees))


def test_id_is_16_hex_characters_and_ignores_case_and_separators():
    assert len(target_id(APP)) == 16
    assert target_id(APP) == target_id("c:/work/app/")
    assert int(target_id(APP), 16) >= 0


def test_ids_differ_between_paths():
    assert target_id(APP) != target_id("C:\\Work\\Other")


def test_path_key_resolves_dot_dot_parts():
    assert path_key("C:/Work/App/../Other") == path_key("c:\\work\\other")


def test_a_project_and_its_worktree_are_listed_with_labels():
    targets = build_targets([_repo(APP, worktrees=[FIX])])
    assert [(t.kind, t.label, t.path) for t in targets] == [
        ("project", "App", APP),
        ("worktree", "App / fix", FIX),
    ]


def test_a_worktrees_guard_root_is_its_project():
    project, worktree = build_targets([_repo(APP, worktrees=[FIX])])
    assert project.guard_root == APP
    assert worktree.guard_root == APP
    assert worktree.project_path == APP


def test_a_missing_folder_is_skipped():
    assert build_targets([_repo("C:\\Gone", exists=False)]) == []


def test_unknown_id_resolves_to_nothing():
    targets = build_targets([_repo(APP)])
    assert find_target(targets, "0123456789abcdef") is None
    assert find_target(targets, targets[0].id) == targets[0]


def test_a_worktree_path_project_folds_under_its_parent():
    groups = group_projects(["C:/Work/App", "C:/Work/App/trees/fix"], FOLDERS)
    assert groups == [RepoGroup(APP, True, (FIX,))]


def test_a_worktree_path_project_with_an_unlisted_parent_offers_only_itself():
    groups = group_projects(["C:/Work/App/trees/fix"], FOLDERS)
    assert groups == [RepoGroup(APP, False, (FIX,))]
    facts = _repo(APP, listed=False, worktrees=[FIX, "C:\\Work\\App\\trees\\other"], folded=groups[0].folded)
    assert [t.path for t in build_targets([facts])] == [FIX]


def test_duplicate_spellings_of_a_project_make_one_group():
    assert len(group_projects(["C:/Work/App", "c:\\work\\app"], FOLDERS)) == 1


def _start_target(path, kind):
    return StartTarget(id="x" * 16, path=path, label="l", kind=kind, project_path=APP, guard_root=APP)


def test_worktree_name_is_the_folder_under_a_configured_worktree_folder():
    assert worktree_name(_start_target(FIX, "worktree"), FOLDERS) == "fix"


def test_worktree_name_is_the_folder_under_the_built_in_worktree_folder():
    assert worktree_name(_start_target(APP + "\\.claude\\worktrees\\bug", "worktree"), []) == "bug"


def test_worktree_name_is_none_for_a_project():
    assert worktree_name(_start_target(APP, "project"), FOLDERS) is None


def test_worktree_name_is_the_worktree_folder_for_a_subfolder_of_a_worktree():
    assert worktree_name(_start_target(FIX + "\\api\\src", "project"), FOLDERS) == "fix"


def test_worktree_name_falls_back_to_the_last_part_for_a_worktree_target_outside_the_folders():
    assert worktree_name(_start_target("C:\\Elsewhere\\feat", "worktree"), FOLDERS) == "feat"
