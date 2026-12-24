/** "N flagged" beside a session's status; nothing when it has no flags. */
export function FlagTag({ count }: { count: number | undefined }) {
  if (!count) return null;
  return (
    <span className="lg-flagtag">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
      </svg>
      {count} flagged
    </span>
  );
}
