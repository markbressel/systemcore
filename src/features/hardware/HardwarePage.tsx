import { getVersion } from "@tauri-apps/api/app";
import { Bluetooth, Cable, Check, CircuitBoard, ClipboardCopy, Cpu, FileDown, MemoryStick, Monitor, MonitorCog, Network, Smartphone, Wifi } from "lucide-react";
import { useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "../../components/feedback/States";
import { StatusBadge } from "../../components/feedback/StatusBadge";
import { HardwareCard } from "../../components/hardware/HardwareCard";
import { PageContainer } from "../../components/layout/PageContainer";
import { StatList } from "../../components/metrics/StatList";
import { formatBytes } from "../../lib/format";
import { t } from "../../lib/i18n";
import { saveReport } from "../../lib/tauri";
import { useHardware } from "../../stores/hardware";
import { useTelemetry } from "../../stores/telemetry";
import { specReport } from "./report";
import type { NetAdapter } from "../../types/telemetry";

export const KINDS: Record<NetAdapter["kind"], { label: string; icon: typeof Wifi }> = {
  ethernet: { label: "Ethernet (cable)", icon: Cable },
  wifi: { label: "Wi-Fi", icon: Wifi },
  bluetooth: { label: "Bluetooth", icon: Bluetooth },
  mobile: { label: "Mobile network", icon: Smartphone },
  other: { label: "Other", icon: Network },
};

const linkSpeed = (bps: number) => (bps >= 1e9 ? `${+(bps / 1e9).toFixed(1)} Gbps` : `${Math.round(bps / 1e6)} Mbps`);

function Adapter({ a }: { a: NetAdapter }) {
  const { label, icon: Icon } = KINDS[a.kind];
  return (
    <li className={`net-adapter${a.internet ? " net-adapter--internet" : ""}`}>
      <Icon className="net-adapter__icon" aria-hidden="true" />
      <div className="net-adapter__text">
        <div className="net-adapter__name">
          {a.name}
          <span className="net-adapter__kind">
            {t(label)}
            {a.virtualAdapter && ` · ${t("virtual")}`}
          </span>
        </div>
        {a.description && <div className="net-adapter__desc">{a.description}</div>}
        <div className="net-adapter__mac u-mono">{a.mac}</div>
      </div>
      <div className="net-adapter__state">
        {a.internet ? <StatusBadge tone="success">{t("Internet")}</StatusBadge> : a.connected ? <StatusBadge tone="info">{t("Connected")}</StatusBadge> : <StatusBadge tone="neutral">{t("Not connected")}</StatusBadge>}
        {a.speedBps != null && <span className="net-adapter__speed u-mono">{linkSpeed(a.speedBps)}</span>}
      </div>
    </li>
  );
}

export function HardwarePage() {
  const { hardware: hw, error } = useHardware();
  const { disks } = useTelemetry();
  const [done, setDone] = useState<{ text: string; failed: boolean } | null>(null);
  if (error) return <ErrorState message={t(error)} />;
  if (!hw) return <LoadingState label={t("Reading hardware inventory…")} />;
  const internet = hw.networkAdapters.find((a) => a.internet);

  const report = async () => specReport(hw, disks, await getVersion().catch(() => null));
  const act = (f: () => Promise<string>) =>
    f()
      .then((text) => setDone({ text, failed: false }))
      .catch((e) => setDone({ text: t("Failed: {error}", { error: t(String(e)) }), failed: true }));

  return (
    <PageContainer
      title={t("Hardware")}
      subtitle={t("Inventory reported by Windows. Values the provider cannot read are marked as not available.")}
      actions={
        <>
          <button type="button" className="button button--secondary" onClick={() => act(async () => (await navigator.clipboard.writeText(await report()), t("Specs copied to the clipboard.")))}>
            <ClipboardCopy className="button__icon" aria-hidden="true" /> {t("Copy specs")}
          </button>
          <button type="button" className="button button--secondary" onClick={() => act(async () => t("Saved to {path}", { path: await saveReport(await report()) }))}>
            <FileDown className="button__icon" aria-hidden="true" /> {t("Save report")}
          </button>
        </>
      }
    >
      {done && (
        <div className={`notice${done.failed ? " notice--danger" : " notice--success"}`} role="status">
          <Check aria-hidden="true" /> {done.text}
          {!done.failed && ` ${t("The report leaves out your computer name and MAC addresses.")}`}
        </div>
      )}
      <div className="grid grid--auto">
        <HardwareCard title={t("Processor")} icon={Cpu}>
          <StatList
            items={[
              [t("Model"), hw.cpu.brand],
              [t("Vendor"), hw.cpu.vendor],
              [t("Architecture"), hw.cpu.architecture],
              [t("Physical cores"), hw.cpu.physicalCores],
              [t("Logical processors"), hw.cpu.logicalProcessors || null],
            ]}
          />
        </HardwareCard>
        <HardwareCard title={t("System")} icon={CircuitBoard}>
          <StatList
            items={[
              [t("Manufacturer"), hw.system.vendor],
              [t("Model"), hw.system.name],
              [t("Motherboard"), [hw.motherboard.vendor, hw.motherboard.name].filter(Boolean).join(" ") || null],
              // Many boards leave the revision empty: no row rather than an empty one.
              ...(hw.motherboard.version ? [[t("Board revision"), hw.motherboard.version] as [string, string]] : []),
              [t("Installed memory"), hw.memoryTotalBytes != null ? formatBytes(hw.memoryTotalBytes, 0) : null],
            ]}
          />
        </HardwareCard>
        <HardwareCard title={t("Memory modules")} icon={MemoryStick} aside={<span>{t("{n} installed", { n: hw.memoryModules.length })}</span>}>
          {hw.memoryModules.length === 0 ? (
            <EmptyState compact>{t("Windows reported no memory module details.")}</EmptyState>
          ) : (
            hw.memoryModules.map((m, i) => (
              <div key={i}>
                <div className="panel__group-title">{t("Module {n}", { n: i + 1 })}{m.slot ? ` · ${m.slot}` : ""}</div>
                <StatList
                  items={[
                    [t("Capacity"), m.capacityBytes != null ? formatBytes(m.capacityBytes, 0) : null],
                    [t("Type"), m.kind],
                    [t("Speed"), m.configuredSpeedMts ?? m.speedMts ? `${m.configuredSpeedMts ?? m.speedMts} MT/s` : null],
                    [t("Part number"), m.partNumber],
                    [t("Manufacturer"), m.manufacturer],
                  ]}
                />
              </div>
            ))
          )}
        </HardwareCard>
        <HardwareCard title={t("Graphics")} icon={Monitor}>
          {hw.gpus.length === 0 ? (
            <EmptyState compact>{t("No GPU reported by the provider.")}</EmptyState>
          ) : (
            hw.gpus.map((g, i) => (
              <StatList
                key={i}
                items={[
                  [t("Model"), g.model],
                  [t("Vendor"), g.vendor],
                  [t("Dedicated memory"), g.vramTotalBytes != null ? formatBytes(g.vramTotalBytes, 0) : null],
                ]}
              />
            ))
          )}
        </HardwareCard>
        <HardwareCard title={t("Operating system")} icon={MonitorCog}>
          <StatList
            items={[
              [t("Edition"), hw.os.longVersion ?? hw.os.name],
              [t("Version"), hw.os.version],
              [t("Build"), hw.os.kernel],
              [t("Computer name"), hw.os.hostName],
            ]}
          />
        </HardwareCard>
        <HardwareCard title={t("Network adapters")} icon={Network} aside={<span>{internet ? t("Internet via {kind}", { kind: t(KINDS[internet.kind].label) }) : t("No internet connection")}</span>}>
          {hw.networkAdapters.length === 0 ? (
            <EmptyState compact>{t("Windows reported no network adapters.")}</EmptyState>
          ) : (
            <ul className="net-adapters">
              {hw.networkAdapters.map((a) => (
                <Adapter key={a.name} a={a} />
              ))}
            </ul>
          )}
        </HardwareCard>
      </div>
    </PageContainer>
  );
}
