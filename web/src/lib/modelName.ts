const FAMILIES = ["opus", "sonnet", "haiku"] as const;
const FAMILY_PATTERN = FAMILIES.join("|");
// A trailing date such as `-20241022` is dropped before matching; only 8 digits count as a date.
const DATE_SUFFIX = /-\d{8}$/;
// A trailing context-size suffix such as `[1m]` is dropped too.
const CONTEXT_SUFFIX = /\[[^\]]*\]$/;
// `claude-opus-4-5`, `claude-sonnet-4`
const FAMILY_FIRST = new RegExp(`^claude-(${FAMILY_PATTERN})-(\\d+)(?:-(\\d{1,2}))?$`);
// `claude-3-5-sonnet`, `claude-3-opus`
const VERSION_FIRST = new RegExp(`^claude-(\\d+)(?:-(\\d{1,2}))?-(${FAMILY_PATTERN})$`);

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function readable(family: string, major: string, minor: string | undefined): string {
  const version = minor === undefined ? major : `${major}.${minor}`;
  return `${titleCase(family)} ${version}`;
}

/** A readable name for a Claude model id, such as "Opus 4.5" for `claude-opus-4-5`. An id that
 *  matches no known family and version pattern is returned unchanged. */
export function modelName(id: string): string {
  const bare = id.replace(CONTEXT_SUFFIX, "").replace(DATE_SUFFIX, "");
  const familyFirst = FAMILY_FIRST.exec(bare);
  if (familyFirst !== null) return readable(familyFirst[1], familyFirst[2], familyFirst[3]);
  const versionFirst = VERSION_FIRST.exec(bare);
  if (versionFirst !== null) return readable(versionFirst[3], versionFirst[1], versionFirst[2]);
  return id;
}
