import type { TerminalTarget } from "../api/types";

export interface Project {
  path: string;
  label: string;
  /** The project's own folder, absent when only some of its worktrees are listed. */
  main: TerminalTarget | null;
  worktrees: TerminalTarget[];
}

export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** The targets grouped by project, in the order the server listed them. */
export function groupByProject(targets: TerminalTarget[]): Project[] {
  const projects = new Map<string, Project>();
  for (const target of targets) {
    const project = projects.get(target.project_path) ?? {
      path: target.project_path,
      label: folderName(target.project_path),
      main: null,
      worktrees: [],
    };
    if (target.kind === "project") project.main = target;
    else project.worktrees.push(target);
    projects.set(target.project_path, project);
  }
  return [...projects.values()];
}

