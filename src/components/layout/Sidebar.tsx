import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState, type KeyboardEvent } from "react";
import { LogIn, LogOut } from "lucide-react";
import logo from "../../assets/logo.png";
import { shownName } from "../../features/auth/accounts";
import type { User } from "../../features/auth/LoginScreen";
import { Avatar } from "../../features/profile/Avatar";
import { useAccount } from "../../stores/accounts";
import { useLicense } from "../../stores/license";
import { t } from "../../lib/i18n";
import { NAV_SECTIONS, type PageId } from "./navigation";
import { polar, slice, spread, VIEW_H, VIEW_W } from "./radial";
import { SystemStatus } from "./SystemStatus";

interface Props {
  active: PageId;
  onSelect: (p: PageId) => void;
  user: User;
  onLogout: () => void;
}

// Radii (viewBox units): the core, the ring of sections, the ring of pages.
const CORE = 38;
const SECTION = [48, 144] as const;
const PAGE = [153, 296] as const;

const press = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

/**
 * Half-circle menu on the sidebar's left edge: the core (logo), a ring of the four sections, and an outer ring
 * that fans out the pages of the picked section (the active page's section until the user picks another).
 */
export function Sidebar({ active, onSelect, user, onLogout }: Props) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
  }, []);

  // Only a click (or Enter) picks a section, and it stays open; navigating elsewhere (Back, links) shows the new
  // page's section.
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(null), [active]);
  const activeSection = NAV_SECTIONS.find((s) => s.pages.some((p) => p.id === active))!;
  const account = useAccount(user.name);
  const pro = useLicense().status === "pro";
  const shown = NAV_SECTIONS.find((s) => s.title === open) ?? activeSection;
  const sectionSlices = spread(NAV_SECTIONS.length);
  const pageSlices = spread(shown.pages.length);

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <img className="sidebar__logo" src={logo} alt="" />
        <span className="sidebar__wordmark">
          SYSTEM<span>CORE</span>
        </span>
      </div>
      <div className={`profile${account ? "" : " profile--guest"}${active === "profile" ? " profile--active" : ""}`}>
        {/* The whole card opens the profile; the button on the right signs out (or in). */}
        <button type="button" className="profile__open" onClick={() => onSelect("profile")} aria-label={t("Open profile")} title={t("Open profile")}>
          <Avatar account={account} size={38} className="profile__avatar" />
          <span className="profile__text">
            <span className="profile__name">{account ? shownName(account) : t("Guest")}</span>
            <span className="profile__kind">
              <span className="profile__dot" aria-hidden="true" />
              {pro ? t("Pro") : account ? t("Local account") : t("Not signed in")}
            </span>
          </span>
        </button>
        <button type="button" className="profile__action" onClick={onLogout} aria-label={user.name ? t("Log out") : t("Log in")} title={user.name ? t("Log out") : t("Log in")}>
          {user.name ? <LogOut aria-hidden="true" /> : <LogIn aria-hidden="true" />}
        </button>
      </div>
      <nav className="sidebar__navigation" aria-label={t("Main")}>
        <svg
          className="radial"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="xMinYMid meet"
        >
          {/* Outer ring: the shown section's pages, fanned out (re-keyed so they animate in on every change). */}
          <g key={shown.title} className="radial__pages">
            {shown.pages.map(({ id, label, icon: Icon }, i) => {
              const [a0, a1, mid] = pageSlices[i];
              const [x, y] = polar((PAGE[0] + PAGE[1]) / 2 + 6, mid);
              return (
                <g
                  key={id}
                  className={`radial__page${id === active ? " radial__page--active" : ""}`}
                  style={{ ["--i" as string]: i }}
                  role="button"
                  tabIndex={0}
                  aria-label={t(label)}
                  aria-current={id === active ? "page" : undefined}
                  onClick={() => onSelect(id)}
                  onKeyDown={press(() => onSelect(id))}
                >
                  <title>{t(label)}</title>
                  <path className="radial__slice" d={slice(PAGE[0], PAGE[1], a0, a1)} />
                  <Icon x={x - 11} y={y - 22} width={22} height={22} className="radial__icon" aria-hidden="true" />
                  <text x={x} y={y + 15} textAnchor="middle" className="radial__label">
                    {t(label)}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Inner ring: the sections. */}
          {NAV_SECTIONS.map(({ title, icon: Icon }, i) => {
            const [a0, a1, mid] = sectionSlices[i];
            const [x, y] = polar((SECTION[0] + SECTION[1]) / 2 + 4, mid);
            const isShown = title === shown.title;
            return (
              <g
                key={title}
                className={`radial__section${title === activeSection.title ? " radial__section--active" : ""}${isShown ? " radial__section--open" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={t(title)}
                aria-expanded={isShown}
                onClick={() => setOpen(title)}
                onKeyDown={press(() => setOpen(title))}
              >
                <title>{t(title)}</title>
                <path className="radial__slice" d={slice(SECTION[0], SECTION[1], a0, a1)} />
                <Icon x={x - 11} y={y - 21} width={22} height={22} className="radial__icon" aria-hidden="true" />
                <text x={x} y={y + 15} textAnchor="middle" className="radial__section-label">
                  {t(title)}
                </text>
              </g>
            );
          })}

          {/* The core. */}
          <circle className="radial__core" cx={0} cy={VIEW_H / 2} r={CORE} />
          <circle className="radial__core-dot" cx={0} cy={VIEW_H / 2} r={12} />
        </svg>
      </nav>
      <div className="sidebar__footer">
        <SystemStatus />
        {version && <span className="sidebar__version">v{version}</span>}
      </div>
    </aside>
  );
}
