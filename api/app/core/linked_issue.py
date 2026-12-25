"""An issue a follow-up is linked to: which one it is, how it reads and what its address is. Pure."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

# Servers a label leaves out, because the repo alone says enough there.
_UNNAMED_HOSTS = ("github.com", "gitlab.com")

# Any https server, because these links came from `gh` itself, which also answers for GitHub Enterprise. The number
# is capped at 18 digits so that it always fits an SQLite integer.
_CREATED_URL = re.compile(
    r"https://(?P<host>[A-Za-z0-9.-]+(?::\d+)?)/(?P<repo_path>[^/\s?#]+/[^/\s?#]+)/issues/(?P<number>[1-9]\d{0,17})/?"
)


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
        server = "" if self.host in _UNNAMED_HOSTS else f"{self.host}/"
        return f"{server}{self.repo_path} #{self.number}"


def from_created_url(url: str) -> Optional[IssueRef]:
    """The GitHub issue at a link `gh issue create` returned, or None when it is not the address of an issue."""
    found = _CREATED_URL.fullmatch(url.strip())
    if found is None:
        return None
    return IssueRef("github", found["host"], found["repo_path"], int(found["number"]))
