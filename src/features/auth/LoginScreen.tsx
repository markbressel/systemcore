import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, Loader2, LogIn, ShieldCheck, User as UserIcon, UserPlus, UserRound } from "lucide-react";
import logo from "../../assets/logo.png";
import { t } from "../../lib/i18n";
import { getAccounts, getRemembered, patchAccount, setAccounts, setRemembered } from "../../stores/accounts";
import { checkLogin, createAccount, rememberedAccount, signUpProblem } from "./accounts";

/** Shown in the password field for a remembered password (the password itself is never stored). */
const SAVED = "•".repeat(10);
/** Length of the exit animation before the app appears. */
const EXIT_MS = 420;

/** Who is using SystemCore: an account name, or null for a guest. */
export type User = { name: string | null };

type Mode = "login" | "signup";

/** Staggered entrance: each block fades up a little after the one before. */
const step = (i: number) => ({ "--i": i }) as CSSProperties;

/** Shown after the splash on every start: log in, sign up, or go on as a guest. */
export function LoginScreen({ onEnter }: { onEnter: (user: User) => void }) {
  const [saved] = useState(() => rememberedAccount(getAccounts(), getRemembered()));
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState(saved?.username ?? "");
  const [password, setPassword] = useState(saved ? SAVED : "");
  const [usingSaved, setUsingSaved] = useState(saved != null);
  const [confirm, setConfirm] = useState("");
  const [rememberMe, setRememberMe] = useState(saved != null);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  // A remembered name is filled in: start in the password field.
  useEffect(() => {
    if (saved) passwordRef.current?.focus();
  }, [saved]);

  const switchMode = (m: Mode) => {
    if (m === mode) return;
    setMode(m);
    setError(null);
    setConfirm("");
    if (m === "signup" || !usingSaved) setPassword("");
    if (m === "signup") setUsingSaved(false);
  };

  const editPassword = (value: string) => {
    // Typing over a remembered password starts a new one.
    if (usingSaved) {
      setUsingSaved(false);
      setPassword(value.replaceAll("•", ""));
    } else {
      setPassword(value);
    }
  };

  const enter = (user: User) => {
    if (user.name) {
      const a = getAccounts().find((x) => x.username === user.name);
      patchAccount(user.name, { lastLoginAt: Date.now(), loginCount: (a?.loginCount ?? 0) + 1 });
    }
    setLeaving(true);
    window.setTimeout(() => onEnter(user), EXIT_MS);
  };

  const fail = (message: string) => {
    setError(message);
    setShake((n) => n + 1);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || leaving) return;
    setBusy(true);
    setError(null);
    try {
      const accounts = getAccounts();
      if (mode === "login") {
        const a = usingSaved && saved && saved.username === username.trim() ? saved : await checkLogin(accounts, username, password);
        if (!a) return fail("Wrong username or password");
        setRemembered(rememberMe ? a : null);
        enter({ name: a.username });
      } else {
        const problem = signUpProblem(accounts, username, password, confirm);
        if (problem) return fail(problem);
        const a = await createAccount(username, password);
        setAccounts([...accounts, a]);
        setRemembered(rememberMe ? a : null);
        enter({ name: a.username });
      }
    } catch (err) {
      fail(String(err));
    } finally {
      setBusy(false);
    }
  };

  const signup = mode === "signup";

  return (
    <div className={`login${leaving ? " login--leaving" : ""}`}>
      <div className="login__glow login__glow--a" aria-hidden="true" />
      <div className="login__glow login__glow--b" aria-hidden="true" />

      {/* Two alternating animation names, so each error shakes the panel again. */}
      <section className={`panel login__card${shake ? ` login__card--shake-${shake % 2}` : ""}`} aria-labelledby="login-title">
        <div className="login__scan" aria-hidden="true" />

        <header className="login__brand" style={step(0)}>
          <div className="login__logo-wrap">
            <img className="login__logo" src={logo} alt="" />
          </div>
          <div>
            <div className="login__wordmark" id="login-title">
              SYSTEM<span>CORE</span>
            </div>
            <div className="login__subtitle">{signup ? t("Create your account") : t("Welcome back")}</div>
          </div>
        </header>

        <div className={`login__tabs login__tabs--${mode}`} role="tablist" style={step(1)}>
          <span className="login__tab-thumb" aria-hidden="true" />
          <button type="button" role="tab" aria-selected={!signup} className={`login__tab${!signup ? " is-active" : ""}`} onClick={() => switchMode("login")}>
            <LogIn aria-hidden="true" /> {t("Log in")}
          </button>
          <button type="button" role="tab" aria-selected={signup} className={`login__tab${signup ? " is-active" : ""}`} onClick={() => switchMode("signup")}>
            <UserPlus aria-hidden="true" /> {t("Sign up")}
          </button>
        </div>

        <form className="login__form" onSubmit={submit} noValidate>
          <label className="login__field" style={step(2)}>
            <span className="login__label">{t("Username")}</span>
            <span className="login__control">
              <UserIcon className="login__control-icon" aria-hidden="true" />
              <input className="input" autoFocus={!saved} autoComplete="username" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
            </span>
          </label>

          <label className="login__field" style={step(3)}>
            <span className="login__label">{t("Password")}</span>
            <span className="login__control">
              <KeyRound className="login__control-icon" aria-hidden="true" />
              <input
                ref={passwordRef}
                className="input"
                type={showPassword && !usingSaved ? "text" : "password"}
                autoComplete={signup ? "new-password" : "current-password"}
                value={password}
                onFocus={(e) => usingSaved && e.target.select()}
                onChange={(e) => editPassword(e.target.value)}
              />
              <button
                type="button"
                className="login__reveal"
                onClick={() => setShowPassword(!showPassword)}
                disabled={usingSaved}
                aria-label={showPassword ? t("Hide password") : t("Show password")}
                title={showPassword ? t("Hide password") : t("Show password")}
              >
                {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </button>
            </span>
          </label>

          {/* One slot, two contents: the panel keeps its size when the tab changes. */}
          <div className="login__swap" style={step(4)}>
            <label className={`login__field login__swap-item${signup ? " is-shown" : ""}`} aria-hidden={!signup}>
              <span className="login__label">{t("Password again")}</span>
              <span className="login__control">
                <ShieldCheck className="login__control-icon" aria-hidden="true" />
                <input className="input" type={showPassword ? "text" : "password"} autoComplete="new-password" tabIndex={signup ? 0 : -1} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </span>
            </label>
            <div className={`login__swap-item login__options${!signup ? " is-shown" : ""}`} aria-hidden={signup}>
              <label className="login__check">
                <input type="checkbox" tabIndex={signup ? -1 : 0} checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
                <span>{t("Remember my password")}</span>
              </label>
            </div>
          </div>

          <p className="login__error" role="alert" style={step(5)}>
            {error && t(error)}
          </p>

          <button type="submit" className="button button--primary login__submit" style={step(5)} disabled={busy || leaving || !username.trim() || !password}>
            {busy ? <Loader2 className="button__icon u-spin" aria-hidden="true" /> : signup ? <UserPlus className="button__icon" aria-hidden="true" /> : <LogIn className="button__icon" aria-hidden="true" />}
            {signup ? t("Create account") : t("Log in")}
          </button>
        </form>

        <div className="login__divider" style={step(6)}>
          <span>{t("or")}</span>
        </div>

        <button type="button" className="button button--secondary login__guest" style={step(6)} onClick={() => enter({ name: null })} disabled={leaving}>
          <UserRound className="button__icon" aria-hidden="true" />
          {t("Continue as guest")}
        </button>

        <p className="login__note" style={step(7)}>
          {t("Accounts are stored on this PC only.")}
        </p>
      </section>
    </div>
  );
}
