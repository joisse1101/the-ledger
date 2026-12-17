const WINDOWS_DRIVE = /^[A-Za-z]:\//;

/** Turns a path Claude gave (often absolute, maybe with backslashes) into the forward-slash,
 *  folder-relative form the changes list uses. A path outside the folder, or one with no folder
 *  to compare against, comes back with only its separators unified. */
export function repoRelativePath(path: string, folder: string | null): string {
  const unified = path.replace(/\\/g, "/");
  if (folder === null) return unified;
  const root = folder.replace(/\\/g, "/").replace(/\/+$/, "");
  if (root === "") return unified;
  const windows = WINDOWS_DRIVE.test(root);
  const head = unified.slice(0, root.length);
  const matches = windows ? head.toLowerCase() === root.toLowerCase() : head === root;
  if (!matches || unified[root.length] !== "/") return unified;
  return unified.slice(root.length + 1);
}
