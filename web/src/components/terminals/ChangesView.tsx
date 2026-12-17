import { type UseQueryResult, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type RefObject } from "react";
import { keys, useTerminalFileDiff } from "../../api/queries";
import { ApiError } from "../../api/client";
import type {
  TerminalChangesFile,
  TerminalChangesReason,
  TerminalChangesResponse,
  TerminalDiffLine,
} from "../../api/types";
import styles from "./ChangesView.module.css";

type ChangesQuery = UseQueryResult<TerminalChangesResponse> & {
  /** Reloads the list; called once when `focusPath` names a file the list does not hold yet. */
  refresh?: () => void;
};

interface Props {
  changes: ChangesQuery;
  portalId: string;
  /** A message box is on screen, so "Ask Claude" has somewhere to put text. */
  canAsk: boolean;
  onAsk: (path: string) => void;
  /** The file whose entry should open and scroll into view. */
  focusPath?: string | null;
  /** Rises on each request for the same file, so asking again opens and scrolls to it again. */
  focusCount?: number;
  /** The session's folder was removed: "Files unavailable" shows without waiting for the request. */
  folderMissing?: boolean;
}

const MARKS: Record<TerminalDiffLine["kind"], string> = { added: "+", removed: "-", context: " " };

const UNAVAILABLE_TEXT: Record<TerminalChangesReason, string> = {
  folder_missing: "The session's folder is gone.",
  no_baseline: "This session started before changes were recorded.",
  not_a_repository: "The changes can't be read right now.",
  git_failed: "The changes can't be read right now.",
};

function summarize(files: TerminalChangesFile[]): string {
  const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const deleted = files.reduce((sum, file) => sum + (file.deleted ?? 0), 0);
  const noun = files.length === 1 ? "file" : "files";
  return `${files.length} ${noun} changed, +${added} -${deleted}`;
}

function sameCounts(a: TerminalChangesFile, b: TerminalChangesFile): boolean {
  return a.added === b.added && a.deleted === b.deleted && a.binary === b.binary && a.committed === b.committed;
}

const NEAR_VIEWPORT_MARGIN = "200px";

/** True once the element is near the viewport, and stays true so scrolling back never refetches.
 *  Without IntersectionObserver (jsdom) it counts as visible. */
function useIsNearViewport(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: NEAR_VIEWPORT_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}

function DiffBody({ portalId, file }: { portalId: string; file: TerminalChangesFile }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useIsNearViewport(ref);
  const diff = useTerminalFileDiff(portalId, file.path, visible);
  if (!visible) return <div ref={ref} className={styles.note}>Loading the diff</div>;

  if (diff.isPending) return <p className={styles.note}>Loading the diff</p>;
  if (diff.isError) {
    if (diff.error instanceof ApiError && diff.error.status === 404) {
      return <p className={styles.note}>This file is no longer changed.</p>;
    }
    return (
      <p className={styles.note}>
        Couldn't load the diff.{" "}
        <button type="button" className={styles.link} onClick={() => void diff.refetch()}>
          Try again
        </button>
      </p>
    );
  }
  const data = diff.data;
  if (data.binary) return <p className={styles.note}>No diff to show for a binary file.</p>;
  if (!data.available) return <p className={styles.note}>The diff can't be shown right now.</p>;
  return (
    <>
      {data.hunks.length > 0 && (
        <div className={styles.diff} role="group" aria-label={`Diff of ${file.path}`}>
          {data.hunks.map((hunk, hunkIndex) => (
            <div key={hunkIndex} className={styles.hunk}>
              {hunk.map((line, lineIndex) => (
                <div key={lineIndex} className={styles.line} data-kind={line.kind}>
                  <span className={styles.no}>{line.old_no ?? ""}</span>
                  <span className={styles.no}>{line.new_no ?? ""}</span>
                  <span className={styles.mark}>{MARKS[line.kind]}</span>
                  <span className={styles.text}>{line.text}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {data.truncated && <p className={styles.note}>This diff is too large to show in full.</p>}
    </>
  );
}

interface ChangedFileProps {
  file: TerminalChangesFile;
  portalId: string;
  open: boolean;
  canAsk: boolean;
  onToggle: () => void;
  onAsk: () => void;
  registerElement: (element: HTMLElement | null) => void;
}

function ChangedFile({ file, portalId, open, canAsk, onToggle, onAsk, registerElement }: ChangedFileProps) {
  return (
    <li className={styles.entry} data-path={file.path} ref={registerElement}>
      <div className={styles.header}>
        <button type="button" className={styles.toggle} aria-expanded={open} onClick={onToggle}>
          <span className={styles.chevron} aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          <span className={styles.path}>{file.path}</span>
          {!file.binary && (
            <span className={styles.counts}>
              <span className={styles.added}>+{file.added ?? 0}</span>{" "}
              <span className={styles.removed}>-{file.deleted ?? 0}</span>
            </span>
          )}
          <span className={styles.label}>{file.committed ? "Committed" : "Not committed"}</span>
        </button>
        {canAsk && (
          <button type="button" className={styles.ask} onClick={onAsk}>
            Ask Claude
          </button>
        )}
      </div>
      {open &&
        (file.binary ? (
          <p className={styles.note}>No diff to show for a binary file.</p>
        ) : (
          <DiffBody portalId={portalId} file={file} />
        ))}
    </li>
  );
}

/** The files Claude changed in this session, each as a diff that opens and closes. */
export function ChangesView({ changes, portalId, canAsk, onAsk, focusPath, focusCount = 0, folderMissing = false }: Props) {
  // Keyed by path and held here, not in the query data, so a refresh keeps what the user closed.
  const [openByPath, setOpenByPath] = useState<Record<string, boolean>>({});
  const elements = useRef(new Map<string, HTMLElement>());
  const handledFocus = useRef<string | null>(null);
  const focusDone = useRef(false);
  const refreshAsked = useRef(false);
  const files = changes.data?.available ? changes.data.files : null;
  const queryClient = useQueryClient();
  const previousFiles = useRef<TerminalChangesFile[] | null>(null);

  // A file whose counts changed has a new diff: drop the cached one so an open entry loads it again.
  useEffect(() => {
    const before = previousFiles.current;
    previousFiles.current = files;
    if (before === null || files === null) return;
    const byPath = new Map(before.map((file) => [file.path, file]));
    for (const file of files) {
      const old = byPath.get(file.path);
      if (old !== undefined && !sameCounts(old, file)) {
        void queryClient.invalidateQueries({ queryKey: keys.terminalFileDiff(portalId, file.path) });
      }
    }
  }, [files, portalId, queryClient]);

  useEffect(() => {
    if (!focusPath) {
      handledFocus.current = null;
      return;
    }
    if (files === null) return;
    const request = `${focusCount}:${focusPath}`;
    if (handledFocus.current !== request) {
      handledFocus.current = request;
      focusDone.current = false;
      refreshAsked.current = false;
    }
    if (focusDone.current) return;
    if (!files.some((file) => file.path === focusPath)) {
      // The list may not hold the file yet: reload it once, and open the entry when it arrives.
      if (!refreshAsked.current) {
        refreshAsked.current = true;
        changes.refresh?.();
      }
      return;
    }
    focusDone.current = true;
    setOpenByPath((current) => ({ ...current, [focusPath]: true }));
    elements.current.get(focusPath)?.scrollIntoView?.({ block: "nearest" });
    // `changes.refresh` is read only at this moment; a new function must not rerun the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPath, focusCount, files]);

  if (folderMissing) {
    return (
      <div className={styles.state} data-testid="changes-view">
        <h3 className={styles.heading}>Files unavailable</h3>
        <p>{UNAVAILABLE_TEXT.folder_missing}</p>
      </div>
    );
  }
  if (changes.isPending) return <p className={styles.state} data-testid="changes-view">Loading changes</p>;
  if (changes.isError) {
    return (
      <div className={styles.state} data-testid="changes-view">
        <p>Couldn't load the changes.</p>
        <button type="button" className={styles.link} onClick={() => void changes.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  const data = changes.data;
  if (!data.available) {
    return (
      <div className={styles.state} data-testid="changes-view">
        <h3 className={styles.heading}>Files unavailable</h3>
        <p>{data.reason ? UNAVAILABLE_TEXT[data.reason] : UNAVAILABLE_TEXT.git_failed}</p>
      </div>
    );
  }
  if (data.files.length === 0) {
    return (
      <div className={styles.state} data-testid="changes-view">
        <h3 className={styles.heading}>No changes yet</h3>
        <p>Files Claude edits will show up here as a diff.</p>
      </div>
    );
  }

  return (
    <div className={styles.view} data-testid="changes-view">
      <p className={styles.summary}>{summarize(data.files)}</p>
      {data.truncated && <p className={styles.note}>Showing the first {data.files.length} files.</p>}
      <ul className={styles.list}>
        {data.files.map((file) => (
          <ChangedFile
            key={file.path}
            file={file}
            portalId={portalId}
            open={openByPath[file.path] ?? true}
            canAsk={canAsk}
            onToggle={() => setOpenByPath((current) => ({ ...current, [file.path]: !(current[file.path] ?? true) }))}
            onAsk={() => onAsk(file.path)}
            registerElement={(element) => {
              if (element) elements.current.set(file.path, element);
              else elements.current.delete(file.path);
            }}
          />
        ))}
      </ul>
    </div>
  );
}
