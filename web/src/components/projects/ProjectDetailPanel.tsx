import { useState } from "react";
import { useDeleteProject, useMeta, useOverview, useProjectInitStatus, useProjectRepos } from "../../api/queries";
import type { InitBlock, Project, TimeRange } from "../../api/types";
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

/** Only blocks that need a re-init are listed; `current` ones are fine and would bury the rest. */
function needsReinit(blocks: InitBlock[]): InitBlock[] {
  return blocks.filter((block) => block.state !== "current");
}

function blockLabel(block: InitBlock): string {
  const where = block.section === null ? block.file : `${block.file} (${block.section})`;
  return `${where}: ${block.state}`;
}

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
  const initStatus = useProjectInitStatus().data?.statuses.find((status) => status.path === project.path);
  // Not gated on is_local: the section only reads.
  const initGroups = [
    { heading: "OpenSpec", blocks: needsReinit(initStatus?.opsx.blocks ?? []) },
    { heading: "Docs", blocks: needsReinit(initStatus?.docs.blocks ?? []) },
  ].filter((group) => group.blocks.length > 0);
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

      {initGroups.length > 0 && (
        <section className={styles.initStatus} aria-label="Init status">
          <h3 className={styles.initTitle}>Init status</h3>
          {initGroups.map((group) => (
            <div key={group.heading}>
              <h4 className={styles.initCommand}>{group.heading}</h4>
              <ul className={styles.initBlocks}>
                {group.blocks.map((block) => (
                  <li key={`${block.file}\u0000${block.section ?? ""}`}>{blockLabel(block)}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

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
