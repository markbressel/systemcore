import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../lib/i18n";
import { updateSettings, useSettings } from "../../stores/settings";
import { useTelemetry } from "../../stores/telemetry";
import { ErrorState } from "../feedback/States";
import type { User } from "../../features/auth/LoginScreen";
import type { PageId } from "./navigation";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

interface Props {
  page: PageId;
  onNavigate: (p: PageId) => void;
  /** null when there is no earlier page. */
  onBack: (() => void) | null;
  user: User;
  /** Back to the sign-in screen. */
  onLogout: () => void;
  children: ReactNode;
}

export function AppShell({ page, onNavigate, onBack, user, onLogout, children }: Props) {
  const { error } = useTelemetry();
  const hidden = useSettings().appearance.sidebarHidden;
  return (
    <div className={`app-shell${hidden ? " app-shell--no-sidebar" : ""}`}>
      {/* The column animates to 0; the menu stays mounted, slides out with it and is inert while hidden. */}
      <div className="app-shell__side" inert={hidden}>
        <Sidebar active={page} onSelect={onNavigate} user={user} onLogout={onLogout} />
      </div>
      <div className="app-shell__main">
        {/* On the main column's left edge, i.e. the menu's edge: it moves with the column, no animation of its own. */}
        <button
          type="button"
          className="app-shell__toggle"
          aria-expanded={!hidden}
          aria-label={hidden ? t("Show menu") : t("Hide menu")}
          title={hidden ? t("Show menu") : t("Hide menu")}
          onClick={() => updateSettings("appearance", { sidebarHidden: !hidden })}
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <Topbar page={page} onBack={onBack} />
        {/* key resets scroll position when switching pages */}
        <main className="app-shell__content" key={page}>
          {error && <ErrorState message={error} />}
          {children}
        </main>
      </div>
    </div>
  );
}
