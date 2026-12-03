import { getVersion } from "@tauri-apps/api/app";
import { useRef, useState, type FormEvent } from "react";
import {
  Award,
  BadgeCheck,
  CalendarDays,
  Check,
  ClipboardCopy,
  Cpu,
  Crown,
  Flame,
  Gamepad2,
  Home,
  Image as ImageIcon,
  Lock,
  Medal,
  MemoryStick,
  Monitor,
  PcCase,
  Repeat,
  Rocket,
  SlidersHorizontal,
  Timer,
  Trophy,
  ImagePlus,
  KeyRound,
  LogIn,
  LogOut,
  Palette,
  RotateCcw,
  Save,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Trash2,
  UserPlus,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog";
import { HardwareCard } from "../../components/hardware/HardwareCard";
import { NAV_SECTIONS, type PageId } from "../../components/layout/navigation";
import { PageContainer } from "../../components/layout/PageContainer";
import { formatBytes } from "../../lib/format";
import { getLanguage, t } from "../../lib/i18n";
import { openLink } from "../../lib/tauri";
import { getAccounts, patchAccount, removeAccount, setRemembered, useAccount, useRemembered } from "../../stores/accounts";
import { useBenchmark } from "../../stores/benchmark";
import { useHardware } from "../../stores/hardware";
import { useJournal } from "../../stores/journal";
import { activateLicense, removeLicense, useLicense } from "../../stores/license";
import { useTelemetry } from "../../stores/telemetry";
import { specReport } from "../hardware/report";
import { BIO_MAX, checkLogin, createAccount, DISPLAY_NAME_MAX, passwordProblem, shownName, type Account } from "../auth/accounts";
import type { User } from "../auth/LoginScreen";
import { daysLeft, PLANS, STORE_URL, type PlanId } from "../license/license";
import { achievements, unlocked, type Achievement } from "./achievements";
import { Avatar, AVATAR_COLORS, pictureFromFile } from "./Avatar";

/** Hero banner presets (styles in _profile.scss). */
const BANNERS: [id: string, label: string][] = [
  ["ember", "Ember"],
  ["aurora", "Aurora"],
  ["ocean", "Ocean"],
  ["forest", "Forest"],
  ["sunset", "Sunset"],
  ["carbon", "Carbon"],
];

const formatDate = (ms: number | string | undefined | null) =>
  ms == null ? "—" : new Date(ms).toLocaleDateString(getLanguage() === "hu" ? "hu-HU" : "en-GB", { year: "numeric", month: "long", day: "numeric" });

const PLAN_NAMES: Record<PlanId, string> = { free: "Free", "pro-yearly": "Pro", "pro-lifetime": "Pro Lifetime" };

/** Profile, security and license of whoever uses SystemCore now. */
export function ProfilePage({ user, onLogout, onNavigate }: { user: User; onLogout: () => void; onNavigate: (p: PageId) => void }) {
  const account = useAccount(user.name);
  return (
    <PageContainer title={t("Profile")} subtitle={account ? t("Your account, how others see you, and your SystemCore license.") : t("You are using SystemCore as a guest.")}>
      <ProfileHero account={account} />
      <div className="profile-page__grid">
        <div className="profile-page__column">
          {account ? (
            <>
              <DetailsPanel key={account.username} account={account} />
              <AchievementsPanel account={account} />
              <SecurityPanel account={account} onLogout={onLogout} />
            </>
          ) : (
            <GuestPanel onLogout={onLogout} />
          )}
        </div>
        <div className="profile-page__column">
          <LicensePanel />
          <RigPanel />
          {account && <PreferencesPanel account={account} onNavigate={onNavigate} />}
        </div>
      </div>
    </PageContainer>
  );
}

// ---- hero ----

function ProfileHero({ account }: { account: Account | null }) {
  const license = useLicense();
  const pro = license.status === "pro";
  return (
    <section className={`panel profile-hero profile-hero--${account?.banner ?? "ember"}`}>
      <div className="profile-hero__identity">
        <div className="profile-hero__avatar-wrap">
          <Avatar account={account} size={96} className="profile-hero__avatar" />
          {pro && (
            <span className="profile-hero__crown" title={t("Pro")}>
              <Crown aria-hidden="true" />
            </span>
          )}
        </div>
        <div className="profile-hero__text">
          <h2 className="profile-hero__name">{account ? shownName(account) : t("Guest")}</h2>
          <div className="profile-hero__handle">{account ? `@${account.username}` : t("Not signed in")}</div>
          {account?.bio && <p className="profile-hero__bio">{account.bio}</p>}
          <div className="profile-hero__badges">
            <span className={`profile-badge profile-badge--${license.status}`}>
              {license.status === "free" ? <Sparkles aria-hidden="true" /> : <Crown aria-hidden="true" />}
              {license.status === "free" ? t("Free") : license.status === "expired" ? t("Pro expired") : t(PLAN_NAMES[license.info.plan])}
            </span>
            <span className="profile-badge">
              {account ? <BadgeCheck aria-hidden="true" /> : <UserRound aria-hidden="true" />}
              {account ? t("Local account") : t("Guest")}
            </span>
          </div>
        </div>
      </div>
      {account && (
        <dl className="profile-hero__stats">
          <div>
            <dt>{t("Member since")}</dt>
            <dd>{formatDate(account.createdAt)}</dd>
          </div>
          <div>
            <dt>{t("Signed in")}</dt>
            <dd>{formatDate(account.lastLoginAt)}</dd>
          </div>
          <div>
            <dt>{t("Sign-ins")}</dt>
            <dd className="profile-hero__count">{account.loginCount ?? 0}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

// ---- profile details ----

function DetailsPanel({ account }: { account: Account }) {
  const [displayName, setDisplayName] = useState(account.displayName ?? "");
  const [bio, setBio] = useState(account.bio ?? "");
  const [color, setColor] = useState(account.color ?? AVATAR_COLORS[0]);
  const [picture, setPicture] = useState(account.avatar ?? null);
  const [banner, setBanner] = useState(account.banner ?? "ember");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const dirty = displayName !== (account.displayName ?? "") || bio !== (account.bio ?? "") || color !== (account.color ?? AVATAR_COLORS[0]) || picture !== (account.avatar ?? null) || banner !== (account.banner ?? "ember");
  const preview: Account = { ...account, displayName, color, avatar: picture ?? undefined };

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setSaved(false);
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      change(setPicture)(await pictureFromFile(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      patchAccount(account.username, { displayName: displayName.trim() || undefined, bio: bio.trim() || undefined, color, avatar: picture ?? undefined, banner });
      setSaved(true);
    } catch {
      setError("Could not save: the picture may be too big for the storage");
    }
  };

  const reset = () => {
    setDisplayName(account.displayName ?? "");
    setBio(account.bio ?? "");
    setColor(account.color ?? AVATAR_COLORS[0]);
    setPicture(account.avatar ?? null);
    setBanner(account.banner ?? "ember");
    setError(null);
  };

  return (
    <HardwareCard title={t("Profile details")} icon={UserRound}>
      <form className="profile-form" onSubmit={save}>
        <div className="profile-form__avatar-row">
          <button type="button" className="profile-form__avatar" onClick={() => fileRef.current?.click()} title={t("Change picture")}>
            <Avatar account={preview} size={72} />
            <span className="profile-form__avatar-edit" aria-hidden="true">
              <ImagePlus />
            </span>
          </button>
          <div className="profile-form__avatar-actions">
            <div className="profile-form__label">
              <Palette aria-hidden="true" /> {t("Avatar color")}
            </div>
            <div className="profile-form__swatches" role="radiogroup" aria-label={t("Avatar color")}>
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={c === color}
                  aria-label={c}
                  className={`profile-form__swatch${c === color ? " is-selected" : ""}`}
                  style={{ background: c }}
                  onClick={() => change(setColor)(c)}
                >
                  {c === color && <Check aria-hidden="true" />}
                </button>
              ))}
            </div>
            <div className="profile-form__picture-buttons">
              <button type="button" className="button button--secondary" onClick={() => fileRef.current?.click()}>
                <ImagePlus className="button__icon" aria-hidden="true" /> {picture ? t("Change picture") : t("Upload picture")}
              </button>
              {picture && (
                <button type="button" className="button button--ghost" onClick={() => change(setPicture)(null)}>
                  <X className="button__icon" aria-hidden="true" /> {t("Remove picture")}
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
          </div>
        </div>

        <div className="profile-form__field">
          <span className="profile-form__label">
            <ImageIcon aria-hidden="true" /> {t("Profile banner")}
          </span>
          <div className="profile-form__banners" role="radiogroup" aria-label={t("Profile banner")}>
            {BANNERS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === banner}
                className={`profile-form__banner profile-hero--${id}${id === banner ? " is-selected" : ""}`}
                onClick={() => change(setBanner)(id)}
              >
                <span>{t(label)}</span>
                {id === banner && <Check aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>

        <label className="profile-form__field">
          <span className="profile-form__label">{t("Display name")}</span>
          <input className="input" maxLength={DISPLAY_NAME_MAX} placeholder={account.username} value={displayName} onChange={(e) => change(setDisplayName)(e.target.value)} />
          <span className="profile-form__hint">{t("Shown in the menu and on this page instead of your username.")}</span>
        </label>

        <label className="profile-form__field">
          <span className="profile-form__label">
            {t("About me")}
            <span className="profile-form__counter">
              {bio.length}/{BIO_MAX}
            </span>
          </span>
          <textarea className="input input--multiline profile-form__bio" maxLength={BIO_MAX} rows={3} placeholder={t("e.g. Ryzen 7, RTX, and too many case fans")} value={bio} onChange={(e) => change(setBio)(e.target.value)} />
        </label>

        <div className="profile-form__field">
          <span className="profile-form__label">{t("Username")}</span>
          <div className="profile-form__readonly">@{account.username}</div>
          <span className="profile-form__hint">{t("You sign in with this; it cannot be changed.")}</span>
        </div>

        {error && <p className="page__note u-danger">{t(error)}</p>}
        <div className="profile-form__actions">
          {saved && !dirty && (
            <span className="profile-form__saved">
              <Check aria-hidden="true" /> {t("Saved")}
            </span>
          )}
          <button type="button" className="button button--ghost" disabled={!dirty} onClick={reset}>
            <RotateCcw className="button__icon" aria-hidden="true" /> {t("Undo changes")}
          </button>
          <button type="submit" className="button button--primary" disabled={!dirty}>
            <Save className="button__icon" aria-hidden="true" /> {t("Save profile")}
          </button>
        </div>
      </form>
    </HardwareCard>
  );
}

// ---- achievements ----

const ACHIEVEMENT_ICONS: Record<Achievement["icon"], LucideIcon> = {
  rocket: Rocket,
  repeat: Repeat,
  medal: Medal,
  palette: Palette,
  flame: Flame,
  trophy: Trophy,
  gamepad: Gamepad2,
  timer: Timer,
  calendar: CalendarDays,
  crown: Crown,
};

function AchievementsPanel({ account }: { account: Account }) {
  const { results } = useBenchmark();
  const { sessions } = useJournal();
  const pro = useLicense().status === "pro";
  const list = achievements({
    createdAt: account.createdAt,
    loginCount: account.loginCount ?? 0,
    hasPicture: !!account.avatar,
    hasBio: !!account.bio,
    benchmarks: results.length,
    sessionLengths: sessions.map((s) => s.endedAt - s.startedAt),
    pro,
    now: Date.now(),
  });
  const done = list.filter(unlocked).length;
  return (
    <HardwareCard
      title={t("Achievements")}
      icon={Award}
      aside={
        <span className="achievements__count">
          <strong>{done}</strong> / {list.length}
        </span>
      }
    >
      <div className="achievements__bar" aria-hidden="true">
        <span style={{ width: `${(done / list.length) * 100}%` }} />
      </div>
      <ul className="achievements">
        {list.map((a) => {
          const Icon = ACHIEVEMENT_ICONS[a.icon];
          const got = unlocked(a);
          return (
            <li key={a.id} className={`achievement${got ? " achievement--unlocked" : ""}`} title={t(a.description)}>
              <span className="achievement__icon">{got ? <Icon aria-hidden="true" /> : <Lock aria-hidden="true" />}</span>
              <span className="achievement__text">
                <span className="achievement__title">{t(a.title)}</span>
                <span className="achievement__description">{t(a.description)}</span>
                {!got && a.goal > 1 && (
                  <span className="achievement__progress">
                    <span className="achievement__track">
                      <span style={{ width: `${(a.progress / a.goal) * 100}%` }} />
                    </span>
                    {Math.floor(a.progress)}/{a.goal}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </HardwareCard>
  );
}

// ---- my PC ----

function RigPanel() {
  const { hardware: hw } = useHardware();
  const { disks } = useTelemetry();
  const { results } = useBenchmark();
  const [copied, setCopied] = useState<boolean | null>(null);
  const best = (pick: (r: (typeof results)[number]) => number | null) =>
    results.reduce<number | null>((m, r) => {
      const v = pick(r);
      return v != null && (m == null || v > m) ? v : m;
    }, null);
  const board = hw && [hw.motherboard.vendor, hw.motherboard.name].filter(Boolean).join(" ");
  const rows: [LucideIcon, string, string | null | undefined][] = [
    [Cpu, "Processor", hw?.cpu.brand],
    [Monitor, "Graphics", hw?.gpus.map((g) => g.model).filter(Boolean).join(", ")],
    [MemoryStick, "Memory", hw?.memoryTotalBytes != null ? formatBytes(hw.memoryTotalBytes, 0) : null],
    [PcCase, "Motherboard", board],
    [SlidersHorizontal, "System", hw?.os.longVersion ?? hw?.os.name],
  ];
  const cpuBest = best((r) => r.cpuScore);
  const gpuBest = best((r) => r.gpuScore);

  const copy = async () => {
    if (!hw) return;
    try {
      await navigator.clipboard.writeText(specReport(hw, disks, await getVersion().catch(() => null)));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <HardwareCard
      title={t("My PC")}
      icon={PcCase}
      aside={
        <button type="button" className="button button--ghost" disabled={!hw} onClick={() => void copy()}>
          {copied ? <Check className="button__icon" aria-hidden="true" /> : <ClipboardCopy className="button__icon" aria-hidden="true" />}
          {copied ? t("Copied") : t("Copy specs")}
        </button>
      }
    >
      <dl className="rig">
        {rows.map(([Icon, label, value]) => (
          <div key={label} className="rig__row">
            <dt>
              <Icon aria-hidden="true" /> {t(label)}
            </dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
      <div className="rig__scores">
        <div className="rig__score">
          <span>{t("Best CPU score")}</span>
          <strong>{cpuBest ?? "—"}</strong>
        </div>
        <div className="rig__score">
          <span>{t("Best GPU score")}</span>
          <strong>{gpuBest ?? "—"}</strong>
        </div>
      </div>
      {copied === false && <p className="page__note u-danger">{t("Could not copy to the clipboard")}</p>}
    </HardwareCard>
  );
}

// ---- preferences ----

function PreferencesPanel({ account, onNavigate }: { account: Account; onNavigate: (p: PageId) => void }) {
  return (
    <HardwareCard title={t("Preferences")} icon={SlidersHorizontal}>
      <label className="profile-form__field">
        <span className="profile-form__label">
          <Home aria-hidden="true" /> {t("Start page")}
        </span>
        <select className="input" value={account.startPage ?? "overview"} onChange={(e) => patchAccount(account.username, { startPage: e.target.value })}>
          {NAV_SECTIONS.map((s) => (
            <optgroup key={s.title} label={t(s.title)}>
              {s.pages
                .filter((p) => p.id !== "profile")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {t(p.label)}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <span className="profile-form__hint">{t("SystemCore opens this page after you sign in.")}</span>
      </label>
      <div className="profile-prefs__links">
        <span className="profile-form__hint">{t("Theme, accent color, language and alerts are in Settings, the same for everyone on this PC.")}</span>
        <button type="button" className="button button--secondary" onClick={() => onNavigate("settings")}>
          <SlidersHorizontal className="button__icon" aria-hidden="true" /> {t("Open Settings")}
        </button>
      </div>
    </HardwareCard>
  );
}

// ---- security ----

function SecurityPanel({ account, onLogout }: { account: Account; onLogout: () => void }) {
  const remembered = useRemembered(account.username);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (!(await checkLogin(getAccounts(), account.username, current))) return setMessage({ ok: false, text: "The current password is wrong" });
      const problem = passwordProblem(next, confirm);
      if (problem) return setMessage({ ok: false, text: problem });
      const fresh = await createAccount(account.username, next);
      patchAccount(account.username, { salt: fresh.salt, hash: fresh.hash });
      setCurrent("");
      setNext("");
      setConfirm("");
      setMessage({ ok: true, text: "Password changed" });
    } catch (err) {
      setMessage({ ok: false, text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <HardwareCard title={t("Security")} icon={ShieldCheck}>
      <form className="profile-form" onSubmit={changePassword}>
        <div className="profile-form__label">
          <KeyRound aria-hidden="true" /> {t("Change password")}
        </div>
        <input className="input" type="password" autoComplete="current-password" placeholder={t("Current password")} value={current} onChange={(e) => setCurrent(e.target.value)} />
        <div className="profile-form__pair">
          <input className="input" type="password" autoComplete="new-password" placeholder={t("New password")} value={next} onChange={(e) => setNext(e.target.value)} />
          <input className="input" type="password" autoComplete="new-password" placeholder={t("New password again")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {message && <p className={`page__note ${message.ok ? "profile-form__ok" : "u-danger"}`}>{t(message.text)}</p>}
        <div className="profile-form__actions">
          <button type="submit" className="button button--secondary" disabled={busy || !current || !next || !confirm}>
            <KeyRound className="button__icon" aria-hidden="true" /> {t("Change password")}
          </button>
        </div>
      </form>

      <div className="profile-security__row">
        <label className="checkbox">
          <input type="checkbox" checked={remembered} onChange={(e) => setRemembered(e.target.checked ? account : null)} />
          {t("Remember my password on this PC")}
        </label>
        <button type="button" className="button button--secondary" onClick={onLogout}>
          <LogOut className="button__icon" aria-hidden="true" /> {t("Log out")}
        </button>
      </div>

      <div className="profile-danger">
        <div>
          <div className="profile-danger__title">{t("Delete account")}</div>
          <p className="page__note">{t("Removes this account and its profile from this PC. The license stays.")}</p>
        </div>
        <button type="button" className="button button--danger" onClick={() => setDeleting(true)}>
          <Trash2 className="button__icon" aria-hidden="true" /> {t("Delete account")}
        </button>
      </div>
      {deleting && <DeleteDialog account={account} onDone={onLogout} onCancel={() => setDeleting(false)} />}
    </HardwareCard>
  );
}

function DeleteDialog({ account, onDone, onCancel }: { account: Account; onDone: () => void; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const confirmDelete = async () => {
    if (!(await checkLogin(getAccounts(), account.username, password))) return setError("The password is wrong");
    removeAccount(account.username);
    onDone();
  };
  return (
    <ConfirmDialog title={t("Delete account “{name}”?", { name: account.username })} confirm={t("Delete account")} danger onConfirm={() => void confirmDelete()} onCancel={onCancel}>
      <p>{t("This cannot be undone. Type your password to confirm.")}</p>
      <input className="input" type="password" autoComplete="current-password" placeholder={t("Password")} value={password} onChange={(e) => setPassword(e.target.value)} />
      {error && <p className="u-danger">{t(error)}</p>}
    </ConfirmDialog>
  );
}

// ---- guest ----

function GuestPanel({ onLogout }: { onLogout: () => void }) {
  return (
    <HardwareCard title={t("Your own profile")} icon={UserPlus}>
      <p className="page__note">{t("Create a free account on this PC to get:")}</p>
      <ul className="profile-perks">
        <li>
          <Check aria-hidden="true" /> {t("Your name and picture in the menu")}
        </li>
        <li>
          <Check aria-hidden="true" /> {t("A remembered sign-in, so you start in one click")}
        </li>
        <li>
          <Check aria-hidden="true" /> {t("Separate profiles when several people use this PC")}
        </li>
      </ul>
      <div className="profile-form__actions profile-form__actions--start">
        <button type="button" className="button button--primary" onClick={onLogout}>
          <UserPlus className="button__icon" aria-hidden="true" /> {t("Sign up")}
        </button>
        <button type="button" className="button button--secondary" onClick={onLogout}>
          <LogIn className="button__icon" aria-hidden="true" /> {t("Log in")}
        </button>
      </div>
    </HardwareCard>
  );
}

// ---- license ----

function LicensePanel() {
  const license = useLicense();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const current: PlanId = license.status === "pro" ? license.info.plan : "free";

  const activate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await activateLicense(key);
      setKey("");
      setMessage({ ok: true, text: "License activated. Thank you for supporting SystemCore!" });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const left = license.status !== "free" ? daysLeft(license.info) : null;

  return (
    <HardwareCard title={t("License")} icon={Crown}>
      <div className={`license-status license-status--${license.status}`}>
        <div className="license-status__icon">{license.status === "free" ? <Sparkles aria-hidden="true" /> : <Crown aria-hidden="true" />}</div>
        <div className="license-status__text">
          <div className="license-status__title">
            {license.status === "free" ? t("Free version") : license.status === "expired" ? t("Your Pro license has expired") : t("SystemCore {plan} is active", { plan: t(PLAN_NAMES[license.info.plan]) })}
          </div>
          <div className="license-status__detail">
            {license.status === "free"
              ? t("Get Pro to remove the ads and limits, and to support the development.")
              : license.status === "pro" && license.earlyAccess
                ? t("Early access: SystemCore Pro is free for a year, until {date} ({days} days left). Thank you for being an early user!", { date: formatDate(license.info.expires), days: left ?? 0 })
                : license.info.expires == null
                ? t("Licensed to {name}. Never expires.", { name: license.info.name })
                : t("Licensed to {name}. Valid until {date} ({days} days left).", { name: license.info.name, date: formatDate(license.info.expires), days: left ?? 0 })}
          </div>
        </div>
      </div>

      <div className="plans">
        {PLANS.map((p) => {
          const isCurrent = p.id === current;
          const best = p.id === "pro-lifetime";
          return (
            <div key={p.id} className={`plan${best ? " plan--best" : ""}${isCurrent ? " plan--current" : ""}`}>
              {best && <span className="plan__ribbon">{t("Best value")}</span>}
              <div className="plan__name">{t(p.name)}</div>
              <div className="plan__price">
                {p.price ?? t("Free")}
                {p.period && <span>{t(p.period)}</span>}
              </div>
              <ul className="plan__features">
                {p.features.map((f) => (
                  <li key={f}>
                    <Check aria-hidden="true" /> {t(f)}
                  </li>
                ))}
              </ul>
              {isCurrent ? (
                <span className="plan__current">
                  <BadgeCheck aria-hidden="true" /> {t("Current plan")}
                </span>
              ) : p.price ? (
                <button type="button" className={`button ${best ? "button--primary" : "button--secondary"} plan__buy`} disabled={!STORE_URL} onClick={() => void openLink(`${STORE_URL}?plan=${p.id}`)}>
                  <ShoppingCart className="button__icon" aria-hidden="true" /> {STORE_URL ? t("Buy") : t("Coming soon")}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {!STORE_URL && <p className="page__note">{t("Online purchase opens soon. Until then you can get a license key from the developer through the feedback form on the About page.")}</p>}

      <form className="license-activate" onSubmit={activate}>
        <div className="profile-form__label">
          <KeyRound aria-hidden="true" /> {t("Activate a license key")}
        </div>
        <div className="license-activate__row">
          <input className="input license-activate__input" spellCheck={false} placeholder="SC1-…" value={key} onChange={(e) => setKey(e.target.value)} />
          <button type="submit" className="button button--primary" disabled={busy || !key.trim()}>
            <BadgeCheck className="button__icon" aria-hidden="true" /> {t("Activate")}
          </button>
        </div>
        {message && <p className={`page__note ${message.ok ? "profile-form__ok" : "u-danger"}`}>{t(message.text)}</p>}
      </form>

      {license.status !== "free" && !(license.status === "pro" && license.earlyAccess) && (
        <div className="license-meta">
          <span>
            <CalendarDays aria-hidden="true" /> {t("Issued")}: {formatDate(license.info.issued)}
          </span>
          <span>
            {t("Key")}: <code>{license.info.id}</code>
          </span>
          <button type="button" className="button button--ghost" onClick={() => setRemoving(true)}>
            <X className="button__icon" aria-hidden="true" /> {t("Remove license")}
          </button>
        </div>
      )}
      {removing && (
        <ConfirmDialog
          title={t("Remove the license from this PC?")}
          confirm={t("Remove license")}
          danger
          onConfirm={() => {
            removeLicense();
            setRemoving(false);
          }}
          onCancel={() => setRemoving(false)}
        >
          {t("SystemCore goes back to the free version. You can activate the same key again later.")}
        </ConfirmDialog>
      )}
    </HardwareCard>
  );
}
