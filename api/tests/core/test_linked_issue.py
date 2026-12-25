"""What an issue link says and how a linked issue reads."""

import pytest

from app.core.linked_issue import IssueRef, from_created_url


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
