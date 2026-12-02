import { Globe, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { StatusBadge } from "../../components/feedback/StatusBadge";
import { HardwareCard } from "../../components/hardware/HardwareCard";
import { t } from "../../lib/i18n";
import { getNetworkChoice, setNetworkChoice, type NetworkChoice } from "../../lib/tauri";
import type { NetAdapter } from "../../types/telemetry";
import { KINDS } from "../hardware/HardwarePage";

const choosable = (a: NetAdapter) => !a.virtualAdapter && (a.kind === "ethernet" || a.kind === "wifi");

/** Pick whether the internet goes through the cable or Wi-Fi when the PC has both. */
export function InternetChoice() {
  const [choice, setChoice] = useState<NetworkChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => getNetworkChoice().then(setChoice).catch((e) => setError(String(e)));
  useEffect(() => void load(), []);

  const pick = async (name: string | null) => {
    setBusy(true);
    setError(null);
    try {
      setChoice(await setNetworkChoice(name));
      // Windows moves the default route a moment later: read again so "In use" follows.
      setTimeout(() => void load(), 2500);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!choice) return null;
  const options = choice.adapters.filter(choosable);
  const inUse = choice.adapters.find((a) => a.internet);
  const preferred = options.find((a) => a.name === choice.preferred) ?? null;

  return (
    <HardwareCard
      title={t("Internet connection")}
      icon={Globe}
      aside={<span>{inUse ? t("Now via {kind}", { kind: t(KINDS[inUse.kind].label) }) : t("No internet connection")}</span>}
    >
      {options.length < 2 ? (
        <p className="page__note">
          {options.length === 1
            ? t("This PC has one way online: {kind}. On a PC with both a network cable and Wi-Fi you can choose here which one the internet uses.", { kind: t(KINDS[options[0].kind].label) })
            : t("No network cable or Wi-Fi adapter was found.")}
        </p>
      ) : (
        <>
          <p className="page__note">{t("When both are connected, the internet goes through the one you pick. Needs administrator rights; a download or call in progress may drop for a moment.")}</p>
          <div className="net-choice" role="radiogroup" aria-label={t("Internet connection")}>
            <button type="button" role="radio" aria-checked={!preferred} disabled={busy} className={`net-choice__option${!preferred ? " net-choice__option--active" : ""}`} onClick={() => void pick(null)}>
              <Sparkles className="net-choice__icon" aria-hidden="true" />
              <span className="net-choice__name">{t("Automatic")}</span>
              <span className="net-choice__hint">{t("Windows decides; usually the cable when both are connected.")}</span>
            </button>
            {options.map((a) => {
              const { label, icon: Icon } = KINDS[a.kind];
              const active = preferred?.name === a.name;
              return (
                <button key={a.name} type="button" role="radio" aria-checked={active} disabled={busy} className={`net-choice__option${active ? " net-choice__option--active" : ""}`} onClick={() => void pick(a.name)}>
                  <Icon className="net-choice__icon" aria-hidden="true" />
                  <span className="net-choice__name">{t("Prefer {kind}", { kind: t(label) })}</span>
                  <span className="net-choice__hint">{a.description ?? a.name}</span>
                  <span className="net-choice__state">
                    {a.internet ? <StatusBadge tone="success">{t("In use")}</StatusBadge> : a.connected ? <StatusBadge tone="info">{t("Connected")}</StatusBadge> : <StatusBadge tone="neutral">{t("Not connected")}</StatusBadge>}
                  </span>
                </button>
              );
            })}
          </div>
          {preferred && !preferred.connected && (
            <p className="notice" role="status">
              <TriangleAlert aria-hidden="true" />
              {t("{kind} is not connected, so the internet keeps using the other connection until it connects.", { kind: t(KINDS[preferred.kind].label) })}
            </p>
          )}
        </>
      )}
      {error && <p className="notice notice--danger" role="alert">{t(error)}</p>}
    </HardwareCard>
  );
}
