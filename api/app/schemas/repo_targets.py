"""The JSON shape of a repo target."""

from __future__ import annotations

from app.domain.repo_targets import RepoTarget


def target_json(target: RepoTarget) -> dict:
    return {"id": target.id, "label": target.label, "kind": target.kind, "path": target.path,
            "project_path": target.project_path}
