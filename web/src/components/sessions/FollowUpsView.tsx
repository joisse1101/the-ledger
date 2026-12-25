import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams, useLocation } from "react-router-dom";
import { useFollowUps, useMeta } from "../../api/queries";
import { useViewportClass } from "../../hooks/useViewportClass";
import {
  FOLLOW_UP_KIND_CHOICES,
  FOLLOW_UP_KIND_LABELS,
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_STATUS_LABELS,
  countByStatus,
  ofKind,
  oldHandovers,
  parseFollowUpKind,
  parseFollowUpNumber,
  parseFollowUpStatus,
  withChoices,
  type FollowUpKindChoice,
} from "../../lib/followUps";
import { ButtonSelector } from "../ButtonSelector";
import { focusWithoutTip, HintTip } from "../HintTip";
import { ClearHandoversDialog } from "./ClearHandoversDialog";
import { OldHandoversBanner } from "./OldHandoversBanner";
import { FollowUpRow } from "./FollowUpRow";
import { FollowUpTrail } from "./FollowUpTrail";
import { useFollowUpActions, Warning } from "./useFollowUpActions";
import styles from "./FollowUpsView.module.css";

const LOAD_FAILED = "Check that the Ledger is running, then refresh the page.";

function Info() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7h.01" />
    </svg>
  );
}

/** The Follow-ups view of Manage Sessions: what the user flagged to come back to, under a Status and a
 *  Kind row, or the trail of the follow-up the address names. The choices are kept in the URL. A device other
 *  than the PC the Ledger runs on only reads, at any width. */
export function FollowUpsView() {
  const [params, setParams] = useSearchParams();
  const query = useFollowUps();
  // Whether this device only reads: the server's answer about it, never the width. Undefined until known,
  // and no action shows until then.
  const meta = useMeta().data;
  const isLocal = meta?.is_local;
  const readOnly = isLocal === undefined ? undefined : !isLocal;
  const canAct = readOnly === false;
  const narrow = useViewportClass() === "narrow";
  const [rowToFocus, setRowToFocus] = useState<number | null>(null);
  // The flag dialog's View in Follow-ups names the row to focus, which may not have loaded yet.
  const location = useLocation();
  const asked = (location.state as { focusFollowUp?: number | null } | null)?.focusFollowUp ?? null;
  useEffect(() => {
    if (asked !== null) setRowToFocus(asked);
  }, [location.key, asked]);
  const listRef = useRef<HTMLUListElement>(null);
  const now = useMemo(() => new Date(), [query.dataUpdatedAt]);

  const [reviewing, setReviewing] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const viewRef = useRef<HTMLElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  // Once the checklist closes, the focus goes back to the banner's button; when the banner is gone, to the
  // first row, else to the view.
  useEffect(() => {
    if (!reviewed) return;
    setReviewed(false);
    focusWithoutTip(reviewRef.current ?? listRef.current?.querySelector<HTMLElement>("[data-item]") ?? viewRef.current);
  }, [reviewed]);

  const all = query.data ?? [];
  const named = parseFollowUpNumber(params);
  // Opening a trail and coming back move the focus with the page; a page loaded on a trail keeps it.
  const cameFrom = useRef(named);
  const toSuggestion = (location.state as { focusSuggestion?: boolean } | null)?.focusSuggestion === true;
  useEffect(() => {
    const before = cameFrom.current;
    if (before === named || !query.data) return;
    cameFrom.current = named;
    if (named !== null) {
      // "Why this match" lands on the reason instead.
      if (!toSuggestion) document.querySelector<HTMLElement>("[data-trail-heading]")?.focus();
      return;
    }
    const title = listRef.current?.querySelector<HTMLElement>(`[data-item="${before}"] h3 a`);
    const heading = document.querySelector<HTMLElement>("h1");
    if (heading && !title) heading.tabIndex = -1;
    focusWithoutTip(title ?? heading ?? viewRef.current);
  }, [named, query.data, toSuggestion]);
  const status = parseFollowUpStatus(params) ?? "waiting";
  const kind = parseFollowUpKind(params);
  const inKind = ofKind(all, kind);
  const counts = countByStatus(inKind);
  const rows = inKind.filter((followUp) => followUp.status === status);
  const old = oldHandovers(all, now);
  const banner = canAct && status === "waiting" && (kind === "all" || kind === "handover") && old.length > 0;
  const nothingWaiting = status === "waiting" && countByStatus(all).waiting === 0;
  // After Undo the row is back, and takes the focus. The lines about an action go when the filters change.
  const { busy, handlers, acted, messages, removedLine, dialog } = useFollowUpActions(`${status} ${kind} ${named}`, (followUp) => {
    setRowToFocus(followUp.id);
    return null;
  });

  useEffect(() => {
    if (rowToFocus === null) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-item="${rowToFocus}"]`);
    if (!row) return;
    row.focus();
    setRowToFocus(null);
  }, [rowToFocus, query.data]);

  const choose = (nextStatus: typeof status, nextKind: FollowUpKindChoice) =>
    setParams((prev) => withChoices(prev, nextStatus, nextKind));

  const loadFailed = query.isError && (
    <p className={styles.alert} role="alert">
      <Warning />
      <span>
        <b>Couldn't load your follow-ups.</b> {LOAD_FAILED}
      </span>
    </p>
  );
  const readOnlyLine = readOnly && (
    <p className={styles.readOnly}>
      <Info />
      <span>Read only on this device. You can look here. To act, open the Ledger on the PC it runs on.</span>
    </p>
  );
  const loading = query.isPending && <p className="lg-empty">Loading the follow-ups…</p>;

  if (named !== null) {
    const followUp = all.find((item) => item.id === named);
    const back = { search: withChoices(params, status, kind).toString() };
    return (
      <section aria-label="Follow-ups" className={styles.view}>
        {readOnlyLine}
        {followUp ? (
          <FollowUpTrail key={followUp.id} followUp={followUp} readOnly={readOnly} back={back} />
        ) : (
          <>
            {loadFailed}
            {loading}
            {query.data && (
              <div className={styles.empty}>
                <h3>There is no follow-up FU-{named}</h3>
                <p>Check the number, or find it in the list.</p>
                <Link className="button" to={back}>
                  Back to Follow-ups
                </Link>
              </div>
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <section ref={viewRef} aria-label="Follow-ups" className={styles.view} tabIndex={-1}>
      {readOnlyLine}
      {!readOnly && !(query.data && nothingWaiting) && (
        <p className={styles.lead}>Things you flagged to come back to: fix later, bookmarks and handovers. Select a title to see its trail.</p>
      )}
      <div className={styles.filters}>
        <ButtonSelector
          className={styles.chips}
          label="Status"
          value={status}
          onChange={(next) => choose(next, kind)}
          options={FOLLOW_UP_STATUSES.map((value) => ({
            value,
            label: (
              <>
                {FOLLOW_UP_STATUS_LABELS[value]} {query.data && <span className="lgcount">{counts[value]}</span>}
              </>
            ),
          }))}
        />
        <ButtonSelector
          className={styles.chips}
          label="Kind"
          value={kind}
          onChange={(next) => choose(status, next)}
          options={FOLLOW_UP_KIND_CHOICES.map((value) => ({ value, label: value === "all" ? "All" : FOLLOW_UP_KIND_LABELS[value] }))}
        />
      </div>
      {loadFailed}
      {loading}
      {messages}
      {banner && <OldHandoversBanner count={old.length} buttonRef={reviewRef} onReview={() => setReviewing(true)} />}
      {query.data && nothingWaiting && (
        <div className={styles.empty}>
          <h3>No follow-ups waiting</h3>
          <p>Press Flag on a session, message or checkpoint to save it for later, bookmark it or hand it over.</p>
          {canAct && meta?.handover_command_installed && (
            <p>
              In an open session you can also type <code>/handover</code>.
            </p>
          )}
          {readOnly && <p className={styles.hint}>Flagging happens on the PC the Ledger runs on.</p>}
          {canAct && narrow && <p className={styles.hint}>To flag something, widen this window and open Timeline.</p>}
          {canAct && !narrow && (
            <>
              <HintTip text="Shows your sessions. Then press Flag on a card, message or checkpoint.">
                {(tipId) => (
                  <Link className="button button-primary" to={{ search: "?view=timeline" }} aria-describedby={tipId}>
                    Open Timeline
                  </Link>
                )}
              </HintTip>
              <p className={styles.hint}>Next: find the session, then press Flag.</p>
            </>
          )}
        </div>
      )}
      {query.data && !nothingWaiting && rows.length === 0 && !acted && (
        <div className={styles.empty} role="status">
          <h3>Nothing matches</h3>
          <p>{kind === "all" ? "Nothing under this status." : "Choose All under Kind, or another status."}</p>
        </div>
      )}
      <ul ref={listRef} className={styles.list}>
        {rows.map((followUp) => (
          <FollowUpRow key={followUp.id} followUp={followUp} now={now} readOnly={readOnly} busy={busy} handlers={handlers} removed={removedLine(followUp.id, true)} />
        ))}
      </ul>
      {dialog}
      {canAct && reviewing && (
        <ClearHandoversDialog
          handovers={old}
          waiting={all.filter((followUp) => followUp.status === "waiting")}
          now={now}
          onClose={() => {
            setReviewing(false);
            setReviewed(true);
          }}
        />
      )}
    </section>
  );
}
