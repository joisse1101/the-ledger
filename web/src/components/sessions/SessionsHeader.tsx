import { useWaitingFollowUpCount } from "../../api/queries";
import type { SessionsView } from "../../lib/sessionFilters";
import { ButtonSelector } from "../ButtonSelector";

export interface SessionsHeaderProps {
  view: SessionsView;
  onViewChange: (view: SessionsView) => void;
}

/** The shared header of Manage Sessions: the page title and the view switch (All sessions, Timeline,
 *  Issues, with the count of Waiting follow-ups). Every view sits under it. */
export function SessionsHeader({ view, onViewChange }: SessionsHeaderProps) {
  const waiting = useWaitingFollowUpCount().data ?? 0;
  const options = [
    { value: "all" as const, label: "All sessions" },
    { value: "timeline" as const, label: "Timeline" },
    {
      value: "issues" as const,
      label: (
        <>
          Issues {waiting > 0 && <span className="lgcount">{waiting}</span>}
          {view === "issues" && waiting > 0 && " waiting"}
        </>
      ),
    },
  ];
  return (
    <div className="lg-pagehead">
      <h1 className="lg-h1">Manage Sessions</h1>
      <ButtonSelector label="Sessions view" hideLabel options={options} value={view} onChange={onViewChange} />
    </div>
  );
}
