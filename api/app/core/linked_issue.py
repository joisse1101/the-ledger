"""An issue a follow-up is linked to: which one it is, how it reads and what its address is. Pure."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable, Optional
from urllib.parse import urlsplit

from app.core.remote_url import GITHUB_HOST

# The most issues a follow-up holds, so that one check of them all stays short.
LINK_MAX = 50
# The most characters of pasted text one request reads.
TEXT_MAX = 4_000
PROVIDER_NAMES = {"github": "GitHub", "gitlab": "GitLab"}

# Servers a label leaves out, because the repo alone says enough there.
_UNNAMED_HOSTS = ("github.com", "gitlab.com")

# Any https server, because these links came from `gh` itself, which also answers for GitHub Enterprise. The number
# is capped at 18 digits so that it always fits an SQLite integer.
_CREATED_URL = re.compile(
    r"https://(?P<host>[A-Za-z0-9.-]+(?::\d+)?)/(?P<repo_path>[^/\s?#]+/[^/\s?#]+)/issues/(?P<number>[1-9]\d{0,17})/?"
)


# What a pasted link may be made of. ASCII only, and nothing may start like a command-line option.
_HOST = re.compile(r"[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?")
_PATH_PART = re.compile(r"[A-Za-z0-9._][A-Za-z0-9._-]*")
_NUMBER = re.compile(r"[1-9][0-9]{0,9}")
_NUMBER_MAX = 2**31 - 1
_SEPARATORS = re.compile(r"[\s,]+")

_NOT_AN_ISSUE = "“{}” is not an issue link or number."
_PASTE_EITHER = " Paste a GitHub or GitLab issue link, or a number such as #123."
_PASTE_LINK = " Paste a full GitHub or GitLab issue link."
NO_REPO = "This project has no GitHub or GitLab repo. Paste the full link instead."
TOO_MANY = f"A follow-up takes at most {LINK_MAX} linked issues."


def already_added(ref: "IssueRef") -> str:
    return f"{PROVIDER_NAMES[ref.provider]} {ref.label} is already added."


def _label_of(host: str, repo_path: str) -> str:
    server = "" if host in _UNNAMED_HOSTS else f"{host}/"
    return f"{server}{repo_path}"


@dataclass(frozen=True)
class IssueRef:
    provider: str  # "github" or "gitlab"
    host: str  # with the port when it has one
    repo_path: str  # owner/repo, or a GitLab group path
    number: int

    def __post_init__(self) -> None:
        # A server's name has no letter case, so one issue must not read as two.
        object.__setattr__(self, "host", self.host.lower())

    @property
    def url(self) -> str:
        separator = "/-/" if self.provider == "gitlab" else "/"
        return f"https://{self.host}/{self.repo_path}{separator}issues/{self.number}"

    @property
    def label(self) -> str:
        return f"{_label_of(self.host, self.repo_path)} #{self.number}"

    @property
    def key(self) -> tuple[str, str, str, int]:
        """What makes two refs the same issue. The letter case of a repo does not, as in the store's index."""
        return (self.provider, self.host, self.repo_path.lower(), self.number)


@dataclass(frozen=True)
class ProjectRepo:
    """The repo a plain number belongs to."""

    provider: str
    host: str
    repo_path: str

    @property
    def label(self) -> str:
        return _label_of(self.host, self.repo_path)


@dataclass(frozen=True)
class Parsed:
    issues: tuple[IssueRef, ...]
    entries: tuple[str, ...]  # what was typed for each of `issues`
    left: tuple[str, ...]  # the refused entries, as typed
    error: Optional[str]  # why the first of `left` was refused


def _split_link(url: str) -> Optional[tuple[str, list[str]]]:
    """`(host, path parts)` of an http or https address without a user name, else None."""
    try:
        parts = urlsplit(url)
    except ValueError:  # a bad IPv6 host
        return None
    if parts.scheme not in ("http", "https") or not _HOST.fullmatch(parts.netloc) or not parts.path.startswith("/"):
        return None
    port = parts.netloc.partition(":")[2]
    if port and not 0 < int(port) <= 65535:
        return None
    return parts.netloc.lower(), parts.path[1:].removesuffix("/").split("/")


def _is_path(parts: list[str]) -> bool:
    return all(_PATH_PART.fullmatch(part) and part not in (".", "..") for part in parts)


def _number(text: str) -> Optional[int]:
    if not _NUMBER.fullmatch(text) or int(text) > _NUMBER_MAX:
        return None
    return int(text)


def _from_link(entry: str) -> Optional[IssueRef]:
    """The issue a pasted link names: github.com's `owner/repo/issues/<n>`, or a GitLab issue or work item."""
    split = _split_link(entry)
    if split is None or len(split[1]) < 4:
        return None
    host, (*repo, kind, last) = split
    dashed = repo[-1] == "-"
    if dashed:
        repo = repo[:-1]
    number = _number(last)
    if number is None or len(repo) < 2 or not _is_path(repo):
        return None
    if host == GITHUB_HOST:
        if dashed or kind != "issues" or len(repo) != 2:
            return None
        return IssueRef("github", host, "/".join(repo), number)
    name = host.partition(":")[0]
    if kind not in ("issues", "work_items") or not (dashed or ("gitlab" in name and "github" not in name)):
        return None
    return IssueRef("gitlab", host, "/".join(repo), number)


def repo_from_web_url(url: str) -> Optional[ProjectRepo]:
    """The repo at a repo's web page, or None for a server that is not known as GitHub or GitLab. A server is
    GitLab when `gitlab` is in its name."""
    split = _split_link(url)
    if split is None or len(split[1]) < 2 or not _is_path(split[1]):
        return None
    host, path = split
    if host == GITHUB_HOST:
        return ProjectRepo("github", host, "/".join(path)) if len(path) == 2 else None
    if "gitlab" in host.partition(":")[0]:
        return ProjectRepo("gitlab", host, "/".join(path))
    return None


def parse(text: str, repo: Optional[ProjectRepo], linked: Iterable[IssueRef]) -> Parsed:
    """Read the entries of `text`, split on spaces, commas and line breaks, as issues to add to a follow-up.
    `repo` is the repo a number means, and `linked` the issues the follow-up has already."""
    taken = {ref.key for ref in linked}
    issues: list[IssueRef] = []
    entries: list[str] = []
    refused: list[tuple[str, str]] = []
    for entry in filter(None, _SEPARATORS.split(text)):
        number = _number(entry.removeprefix("#"))
        if number is None:
            ref = _from_link(entry)
            if ref is None:
                hint = _PASTE_LINK if repo is None else _PASTE_EITHER
                refused.append((entry, _NOT_AN_ISSUE.format(entry) + hint))
                continue
        elif repo is None:
            refused.append((entry, NO_REPO))
            continue
        else:
            ref = IssueRef(repo.provider, repo.host, repo.repo_path, number)
        if ref.key in taken:
            refused.append((entry, already_added(ref)))
        elif len(taken) >= LINK_MAX:
            refused.append((entry, TOO_MANY))
        else:
            taken.add(ref.key)
            issues.append(ref)
            entries.append(entry)
    return Parsed(
        tuple(issues), tuple(entries), tuple(entry for entry, _ in refused), refused[0][1] if refused else None
    )


def from_created_url(url: str) -> Optional[IssueRef]:
    """The GitHub issue at a link `gh issue create` returned, or None when it is not the address of an issue."""
    found = _CREATED_URL.fullmatch(url.strip())
    if found is None:
        return None
    return IssueRef("github", found["host"], found["repo_path"], int(found["number"]))
