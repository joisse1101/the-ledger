import type { ReactNode } from "react";
import { BanIcon, EyeIcon, PencilIcon, ShieldIcon } from "../icons";

/** The small icon of a permission mode. A mode the view does not offer gets the shield. */
export function ModeIcon({ mode }: { mode: string | null }): ReactNode {
  switch (mode) {
    case "acceptEdits":
      return <PencilIcon />;
    case "plan":
      return <EyeIcon />;
    case "bypassPermissions":
      return <BanIcon />;
    default:
      return <ShieldIcon width={16} height={16} />;
  }
}
