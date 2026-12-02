import { useState } from "react";
import { useDeleteProject, useMeta, useOverview, useProjectRepos } from "../../api/queries";
import type { Project, TimeRange } from "../../api/types";
import { ConfirmDialog } from "../ConfirmDialog";
import { CostEstimateNote } from "../CostEstimateNote";
import { ActivityLineChart } from "../overview/ActivityLineChart";
import { GroupBarChart } from "../overview/GroupBarChart";
import { GroupDonutChart } from "../overview/GroupDonutChart";
import { TimeRangeSelector } from "../overview/TimeRangeSelector";
import styles from "./ProjectDetailPanel.module.css";
import { ProjectSummaryStats } from "./ProjectSummaryStats";

export interface ProjectDetailPanelProps {
  project: Project;
  /** The project was deleted: the page closes its panel. */
  onDeleted: () => void;
}

// Hourly, unlike Overview's own 30-minute default - a single project's activity is sparser, so
// finer blocks would mostly be empty.
const BUCKET_MINUTES = 60;

/** One project's panel, shown inline beneath its row in the Projects list: the Overview time range
 *  plus that project's charts grouped by work stream (worktree, else git branch), an "Open project"
 *  link to its repo's web page (when it has a remote), and (on the machine running the app only) a
 *  "Delete project" button that opens a confirmation modal. The page renders it with
 *  `key={project.path}`, so the range starts at "All time" for every newly opened project and a
 *  fresh query never shows a previous project's charts. */
export function ProjectDetailPanel({ project, onDeleted }: ProjectDetailPanelProps) {
  const [range, setRange] = useState<TimeRange>("All time");
  const [confirming, setConfirming] = useState(false);
  const overview = useOverview(range, { project: project.path, groupBy: "worktree", bucketMinutes: BUCKET_MINUTES });
  const deleteProject = useDeleteProject();
  // Deletes are local-only server-side, so no other device is even shown the button.
  const isLocal = useMeta().data?.is_local === true;
  const repoUrl = useProjectRepos().data?.repos.find((repo) => repo.path === project.path)?.url;
  const data = overview.data;

  const closeConfirm = () => {
    setConfirming(false);
    deleteProject.reset(); // a failure shown last time shouldn't greet the next attempt
  };

  const confirmDelete = () => {
    deleteProject.mutate(project.path, {
      onSuccess: () => {
        setConfirming(false);
        onDeleted();
      },
    });
  };

  return (
    <section className={styles.root} aria-label={`Charts for ${project.name}`}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 className={styles.title}>{project.name}</h2>
          <code className={styles.path}>{project.path}</code>
        </div>
        <div className={styles.actions}>
          {repoUrl && (
            <a className="button" href={repoUrl} target="_blank" rel="noopener noreferrer">
              Open project
            </a>
          )}
          {isLocal && (
            <button type="button" className={`button button-danger ${styles.danger}`} onClick={() => setConfirming(true)}>
              Delete project
            </button>
          )}
        </div>
      </header>

      <TimeRangeSelector value={range} onChange={setRange} availableRanges={data?.available_ranges} />

      {data && !data.empty && (
        <>
          <div className="overview-top">
            <GroupDonutChart
              groups={data.groups}
              groupOrder={data.group_order}
              groupLabel="worktree"
              metric="tokens"
            />
            <div>
              <ProjectSummaryStats summary={data.summary} />
              <CostEstimateNote summary={data.summary} />
            </div>
          </div>
          <GroupBarChart groups={data.groups} groupOrder={data.group_order} groupLabel="worktree" headingLevel={3} />
          <ActivityLineChart activity={data.activity} bucketMinutes={BUCKET_MINUTES} headingLevel={3} />
        </>
      )}

      {data?.empty && (
        <p className="muted">
          {range === "All time"
            ? "No sessions found for this project."
            : `No sessions found for ${range.toLowerCase()}.`}
        </p>
      )}

      <ConfirmDialog
        open={confirming}
        title={`Delete ${project.name}?`}
        confirmLabel={deleteProject.isPending ? "Deleting…" : "Delete project"}
        pending={deleteProject.isPending}
        error={deleteProject.isError ? deleteProject.error.message : null}
        onConfirm={confirmDelete}
        onCancel={closeConfirm}
      >
        <p>
          Delete project <code>{project.path}</code> from ~/.claude.json and remove all of its on-disk session
          transcripts? This cannot be undone.
        </p>
      </ConfirmDialog>
    </section>
  );
}
