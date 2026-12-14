"""The JSON shape of a project row."""

from __future__ import annotations

from app.repositories import claude_projects
from app.schemas.common import iso
from app.domain.project_init import InitCheck, ProjectInitStatus
from app.domain.project_repo import ProjectRepo


def project_repo_item(repo: ProjectRepo) -> dict:
    return {"path": repo.path, "host": repo.host, "url": repo.url, "issues": repo.issues, "prs": repo.prs}


def _init_check_json(check: InitCheck) -> dict:
    return {
        "status": check.status,
        "blocks": [{"file": b.file, "section": b.section, "state": b.state} for b in check.blocks],
    }


def project_init_item(status: ProjectInitStatus) -> dict:
    return {"path": status.path, "opsx": _init_check_json(status.opsx), "docs": _init_check_json(status.docs)}


def project_item(project: claude_projects.ClaudeProject) -> dict:
    return {
        "path": project.path,
        "name": project.name,
        "trust_accepted": project.trust_accepted,
        "last_session_id": project.last_session_id,
        "last_version": project.last_version,
        "last_cost": project.last_cost,
        "last_start_time": iso(project.last_start_time),
        "last_duration_ms": project.last_duration_ms,
        "lines_added": project.lines_added,
        "lines_removed": project.lines_removed,
        "mcp_servers": project.mcp_servers,
    }


def projects_json(projects: list[claude_projects.ClaudeProject]) -> dict:
    return {"projects": [project_item(p) for p in projects]}
