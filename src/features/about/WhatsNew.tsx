import { getVersion } from "@tauri-apps/api/app";
import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { StatusBadge } from "../../components/feedback/StatusBadge";
import { getLanguage, t } from "../../lib/i18n";
import { CHANGELOG } from "./changelog";

/** "What's new in SystemCore": the release timeline. */
export function WhatsNew() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
  }, []);
  const lang = getLanguage() === "hu" ? "hu" : "en";
  return (
    <aside className="panel news-changelog">
      <h2 className="panel__title">
        <Sparkles className="panel__icon" aria-hidden="true" /> {t("What's new in SystemCore")}
      </h2>
      <ol className="news-changelog__list">
        {CHANGELOG.map((r, i) => (
          <li key={r.version} className={`news-changelog__release${i === 0 ? " news-changelog__release--latest" : ""}`}>
            <details open={i < 2}>
              <summary>
                <span className="news-changelog__version">{r.version === "next" ? t("Coming next") : `v${r.version}`}</span>
                {r.version === version && <StatusBadge tone="success">{t("Installed")}</StatusBadge>}
                <span className="news-changelog__date">{new Date(r.date).toLocaleDateString(getLanguage())}</span>
                <span className="news-changelog__title">{r.title[lang]}</span>
              </summary>
              <ul>
                {r.items.map((it) => (
                  <li key={it.en}>{it[lang]}</li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
    </aside>
  );
}
