"""What an issue link says and how a linked issue reads."""

import pytest

from app.core.linked_issue import IssueRef, ProjectRepo, from_created_url, parse, repo_from_web_url


def test_reads_a_github_com_link():
    ref = from_created_url("https://github.com/alice/mock-app/issues/12")

    assert ref == IssueRef("github", "github.com", "alice/mock-app", 12)
    assert ref.url == "https://github.com/alice/mock-app/issues/12"


def test_reads_a_link_on_another_github_host_with_its_port():
    ref = from_created_url(" https://GitHub.Example.com:8443/alice/Mock-App/issues/3/\n")

    assert ref == IssueRef("github", "github.example.com:8443", "alice/Mock-App", 3)
    assert ref.url == "https://github.example.com:8443/alice/Mock-App/issues/3"


@pytest.mark.parametrize(
    "url",
    [
        "",
        "see the tracker",
        "http://github.com/alice/mock-app/issues/1",
        "https://github.com/alice/mock-app/pull/1",
        "https://github.com/alice/mock-app/issues",
        "https://github.com/alice/mock-app/issues/0",
        "https://github.com/alice/mock-app/issues/1?tab=x",
        "https://github.com/alice/issues/1",
        "https://testuser@github.com/alice/mock-app/issues/1",
        "https://github.com/alice/mock-app/issues/99999999999999999999",
    ],
)
def test_returns_none_for_a_link_that_is_no_issue(url):
    assert from_created_url(url) is None


@pytest.mark.parametrize("host", ["github.com", "gitlab.com"])
def test_the_label_leaves_out_the_public_servers(host):
    assert IssueRef("github", host, "alice/mock-app", 12).label == "alice/mock-app #12"


def test_the_label_names_any_other_server():
    ref = IssueRef("github", "github.example.com", "alice/mock-app", 12)

    assert ref.label == "github.example.com/alice/mock-app #12"


def test_a_gitlab_address_has_the_dash_part():
    ref = IssueRef("gitlab", "gitlab.example.com", "bob/tools/mock-api", 7)

    assert ref.url == "https://gitlab.example.com/bob/tools/mock-api/-/issues/7"


REPO = ProjectRepo("github", "github.com", "alice/mock-app")
GITLAB_REPO = ProjectRepo("gitlab", "gitlab.example.com", "bob/mock-api")


@pytest.mark.parametrize(
    "link, expected",
    [
        ("https://github.com/alice/mock-app/issues/12", ("github", "github.com", "alice/mock-app", 12)),
        ("http://GitHub.com/alice/Mock-App/issues/12/", ("github", "github.com", "alice/Mock-App", 12)),
        ("https://gitlab.com/bob/mock-api/-/issues/4", ("gitlab", "gitlab.com", "bob/mock-api", 4)),
        ("https://gitlab.example.com/bob/mock-api/-/work_items/45", ("gitlab", "gitlab.example.com", "bob/mock-api", 45)),
        ("https://gitlab.example.com/bob/tools/mock-api/issues/7", ("gitlab", "gitlab.example.com", "bob/tools/mock-api", 7)),
        ("https://gitlab.example.com/bob/mock-api/work_items/7", ("gitlab", "gitlab.example.com", "bob/mock-api", 7)),
        ("https://code.example.com:8443/bob/mock-api/-/issues/7", ("gitlab", "code.example.com:8443", "bob/mock-api", 7)),
        ("https://github.com/alice/mock-app/issues/12?tab=x", ("github", "github.com", "alice/mock-app", 12)),
        ("https://github.com/alice/mock-app/issues/12#issuecomment-1", ("github", "github.com", "alice/mock-app", 12)),
        ("https://github.com/alice/.github/issues/2147483647", ("github", "github.com", "alice/.github", 2147483647)),
    ],
)
def test_reads_each_accepted_link(link, expected):
    parsed = parse(link, None, ())

    assert (parsed.issues, parsed.entries, parsed.left, parsed.error) == ((IssueRef(*expected),), (link,), (), None)


@pytest.mark.parametrize(
    "entry",
    [
        "mock-api/45",
        "see",
        "github.com/alice/mock-app/issues/1",
        "ftp://github.com/alice/mock-app/issues/1",
        "https:github.com/alice/mock-app/issues/1",
        "https://github.com/alice/mock-app/pull/1",
        "https://github.com/alice/mock-app/issues",
        "https://github.com/alice/mock-app/issues/1/edit",
        "https://github.com/alice/issues/1",
        "https://github.com/alice/tools/mock-app/issues/1",
        "https://github.com/alice/mock-app/-/issues/1",
        "https://github.com/alice/mock-app/work_items/1",
        "https://www.github.com/alice/mock-app/issues/1",
        "https://github.example.com/alice/mock-app/issues/1",
        "https://code.example.com/bob/mock-api/issues/1",
        "https://gitlab.example.com/bob/mock-api/-/merge_requests/1",
        "https://gitlab.example.com/mock-api/-/issues/1",
        "https://testuser@github.com/alice/mock-app/issues/1",
        "https://testuser:mock@gitlab.com/bob/mock-api/-/issues/1",
        "https://git_lab.example.com/bob/mock-api/-/issues/1",
        "https://-gitlab.example.com/bob/mock-api/-/issues/1",
        "https://gitlab.example.com:99999/bob/mock-api/-/issues/1",
        "https://gitlab.example.com:x/bob/mock-api/-/issues/1",
        "https://[gitlab/bob/mock-api/-/issues/1",
        "https://gitlab.example.com/bob/mock;api/-/issues/1",
        "https://gitlab.example.com/bob/mock%20api/-/issues/1",
        "https://gitlab.example.com/bob//mock-api/-/issues/1",
        "https://gitlab.example.com/bob/-x/-/issues/1",
        "https://github.com/alice/../issues/1",
        "https://gitlab.example.com/bob/./mock-api/-/issues/1",
        "https://github.com/alice/möck/issues/1",
        "https://github.com/alice/mock-app/issues/0",
        "https://github.com/alice/mock-app/issues/2147483648",
        "https://github.com/alice/mock-app/issues/١",
        "#0",
        "2147483648",
        "#١",
        "##1",
        "#",
    ],
)
def test_refuses_everything_else_and_gives_it_back_as_typed(entry):
    parsed = parse(entry, None, ())

    assert (parsed.issues, parsed.left) == ((), (entry,))
    assert parsed.error == f"“{entry}” is not an issue link or number. Paste a full GitHub or GitLab issue link."


def test_the_refusal_offers_a_number_when_the_project_has_a_repo():
    assert parse("mock-api/45", REPO, ()).error == (
        "“mock-api/45” is not an issue link or number. Paste a GitHub or GitLab issue link, or a number such as #123."
    )


@pytest.mark.parametrize(
    "entry, repo, expected",
    [
        ("#123", REPO, IssueRef("github", "github.com", "alice/mock-app", 123)),
        ("45", GITLAB_REPO, IssueRef("gitlab", "gitlab.example.com", "bob/mock-api", 45)),
    ],
)
def test_a_number_means_the_project_repo(entry, repo, expected):
    assert parse(entry, repo, ()).issues == (expected,)


def test_a_number_without_a_repo_asks_for_the_link():
    parsed = parse("#123", None, ())

    assert (parsed.issues, parsed.left) == ((), ("#123",))
    assert parsed.error == "This project has no GitHub or GitLab repo. Paste the full link instead."


def test_splits_on_spaces_commas_and_line_breaks_and_keeps_the_order_and_first_reason():
    text = " #3,mock-api/45\nhttps://gitlab.com/bob/mock-api/-/issues/4\r\n\t#2 , x "

    parsed = parse(text, REPO, ())

    assert [ref.number for ref in parsed.issues] == [3, 4, 2]
    assert parsed.left == ("mock-api/45", "x") and "mock-api/45" in parsed.error


@pytest.mark.parametrize(
    "linked, entry, reason",
    [
        (
            IssueRef("github", "github.com", "alice/mock-app", 12), "#12",
            "GitHub alice/mock-app #12 is already added.",
        ),
        (
            IssueRef("github", "github.com", "Alice/Mock-App", 12), "https://GITHUB.com/alice/mock-app/issues/12",
            "GitHub alice/mock-app #12 is already added.",
        ),
        (
            IssueRef("gitlab", "gitlab.example.com", "bob/mock-api", 45),
            "https://gitlab.example.com/bob/mock-api/-/work_items/45",
            "GitLab gitlab.example.com/bob/mock-api #45 is already added.",
        ),
    ],
)
def test_a_linked_issue_is_already_added(linked, entry, reason):
    parsed = parse(entry, REPO, (linked,))

    assert (parsed.issues, parsed.left, parsed.error) == ((), (entry,), reason)


def test_the_second_of_two_entries_for_one_issue_is_already_added():
    base = "https://gitlab.example.com/bob/mock-api/-"

    parsed = parse(f"{base}/issues/45 {base}/work_items/45", None, ())

    assert parsed.entries == (f"{base}/issues/45",) and parsed.left == (f"{base}/work_items/45",)
    assert parsed.error == "GitLab gitlab.example.com/bob/mock-api #45 is already added."


def test_the_same_path_and_number_on_another_server_is_another_issue():
    linked = (IssueRef("gitlab", "gitlab.com", "bob/mock-api", 7),)

    assert len(parse("https://gitlab.example.com/bob/mock-api/-/issues/7", None, linked).issues) == 1


def test_a_follow_up_takes_fifty_issues():
    linked = [IssueRef("github", "github.com", "alice/mock-app", n) for n in range(1, 50)]

    parsed = parse("#50 #51", REPO, linked)

    assert [ref.number for ref in parsed.issues] == [50] and parsed.left == ("#51",)
    assert parsed.error == "A follow-up takes at most 50 linked issues."


@pytest.mark.parametrize(
    "url, expected",
    [
        ("https://github.com/alice/mock-app", REPO),
        ("https://gitlab.example.com/bob/mock-api", GITLAB_REPO),
        ("https://code.example.com/bob/mock-api", None),
        ("https://github.example.com/alice/mock-app", None),
        ("https://github.com/alice/tools/mock-app", None),
        ("https://gitlab.example.com/mock-api", None),
        ("https://gitlab.example.com/bob/-mock", None),
    ],
)
def test_knows_the_repo_of_a_web_page_only_on_github_and_gitlab(url, expected):
    assert repo_from_web_url(url) == expected
