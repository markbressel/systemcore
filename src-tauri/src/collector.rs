//! Centralized telemetry collection. One background thread owns every sysinfo handle,
//! samples on a fixed schedule, publishes events, and keeps the latest snapshot for late subscribers.

use crate::domain::*;
use crate::platform::windows as win;
use crate::history::{self, SharedHistory};
use crate::prefs::{Alerts, HogWatch, LeakWatch, ProcSample, SharedPrefs};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::{
    Components, CpuRefreshKind, Disks, Gpus, MemoryRefreshKind, Networks, ProcessRefreshKind,
    ProcessesToUpdate, System, UpdateKind,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

pub type Shared = Arc<Mutex<Latest>>;

const TICK: Duration = Duration::from_secs(1);
// Cadence in ticks (1 tick = 1 s). CPU and network sample every tick.
const MEMORY_EVERY: u64 = 2;
const PROCESS_EVERY: u64 = 2;
const GPU_EVERY: u64 = 2;
const DISK_EVERY: u64 = 2;
const TEMP_EVERY: u64 = 5;

const HEALTH_EVERY: u64 = 60;
const LEAK_EVERY: u64 = 300;
/// Minimum gap between two "too hot, slowing down" notifications for the same device.
const THROTTLE_NOTE_GAP: u64 = 600;

const SRC_SYS: &str = "sysinfo";
const SRC_FREQ: &str = "PDH Processor Information (Task Manager method)";
const SRC_FREQ_FALLBACK: &str = "CallNtPowerInformation (may report base clock)";
const SRC_TEMP: &str = "WMI thermal zone";
const SRC_LHM: &str = "LibreHardwareMonitor (WMI)";
const SRC_SMN: &str = "AMD SMU sensor (PawnIO)";
const SRC_GPU: &str = "D3DKMT / PDH";
const SRC_NVML: &str = "NVIDIA NVML";
const SRC_KMT: &str = "D3DKMT adapter perf data";
const SRC_ADL: &str = "AMD ADL performance log";
const SRC_PDH_GPU: &str = "PDH GPU Adapter Memory";
const SRC_COMMIT: &str = "GetPerformanceInfo";

const NOTE_CPU_TEMP: &str = "Needs the PawnIO driver";
const NOTE_CPU_TEMP_ADMIN: &str = "Run SystemCore as administrator";
const NOTE_NVIDIA_ONLY: &str = "NVIDIA GPUs only for now";
const NOTE_DRIVER: &str = "Not reported by the graphics driver";
const NOTE_FPS_ADMIN: &str = "Run SystemCore as administrator to measure FPS";
const NOTE_NO_FRAMES: &str = "This app is not rendering frames";
const SRC_ETW: &str = "ETW present events";
const SRC_PING: &str = "TCP connect to 1.1.1.1:443";

/// A frame metric with no value: why it is missing depends on whether ETW could be started at all.
fn idle_fps(measuring: bool, unit: &'static str) -> Metric<f32> {
    if measuring {
        Metric::missing(Status::TemporarilyUnavailable, unit, SRC_ETW).with_note(NOTE_NO_FRAMES)
    } else {
        Metric::missing(Status::Unsupported, unit, SRC_ETW).with_note(NOTE_FPS_ADMIN)
    }
}

/// Handshake time to Cloudflare's anycast address: works without admin rights, unlike raw ICMP sockets.
fn ping() -> Option<f32> {
    let addr = std::net::SocketAddr::from(([1, 1, 1, 1], 443));
    let t = Instant::now();
    std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(1500)).ok()?;
    Some(t.elapsed().as_secs_f32() * 1000.0)
}

/// CPU thermal throttling, inferred: Windows has no direct flag, so a hot CPU that runs under load
/// below its base clock (or anything at 95 °C+, where CPUs start protecting themselves) counts.
pub fn cpu_throttling(temp_c: Option<f32>, usage: Option<f32>, mhz: Option<u64>, base_mhz: Option<u64>) -> Option<bool> {
    let t = temp_c?;
    let slow = matches!((usage, mhz, base_mhz), (Some(u), Some(f), Some(b)) if u >= 50.0 && b > 0 && (f as f32) < b as f32 * 0.9);
    Some(t >= 95.0 || (t >= 85.0 && slow))
}

/// Bytes per second from two cumulative counters.
/// `None` if the counter went backwards (adapter reset/reconnect) so no fake spike is produced.
pub fn rate(prev: u64, cur: u64, secs: f64) -> Option<f64> {
    if cur < prev || secs <= 0.0 { None } else { Some((cur - prev) as f64 / secs) }
}

/// sysinfo reports per-process CPU as % of one core; Task Manager shows % of the whole machine.
pub fn normalize_process_cpu(raw: f32, logical_cpus: usize) -> f32 {
    (raw / logical_cpus.max(1) as f32).clamp(0.0, 100.0)
}

/// Turns cumulative per-key counters into per-second rates, remembering the previous sample.
#[derive(Default)]
struct RateTracker {
    prev: HashMap<String, (u64, u64)>,
    at: Option<Instant>,
}

impl RateTracker {
    /// Returns (rate_a, rate_b) for each key in the same order as `samples`.
    fn update(&mut self, samples: &[(String, u64, u64)], source: &'static str, now: u64) -> Vec<(Metric<f64>, Metric<f64>)> {
        let elapsed = self.at.map(|t| t.elapsed().as_secs_f64());
        self.at = Some(Instant::now());
        let mut next = HashMap::new();
        let out = samples
            .iter()
            .map(|(key, a, b)| {
                next.insert(key.clone(), (*a, *b));
                match (self.prev.get(key), elapsed) {
                    (Some(&(pa, pb)), Some(secs)) => (
                        Metric::from_option(rate(pa, *a, secs), "B/s", source, now, Status::TemporarilyUnavailable),
                        Metric::from_option(rate(pb, *b, secs), "B/s", source, now, Status::TemporarilyUnavailable),
                    ),
                    _ => (Metric::missing(Status::Initializing, "B/s", source), Metric::missing(Status::Initializing, "B/s", source)),
                }
            })
            .collect();
        self.prev = next;
        out
    }
}

struct Collector {
    sys: System,
    networks: Option<Networks>,
    disks: Option<Disks>,
    gpus: Option<Gpus>,
    components: Option<Components>,
    pdh: Option<win::pdh::Pdh>,
    nvidia: Option<win::nvidia::Nvidia>,
    disk_health: HashMap<String, win::wmi_sources::DiskHealth>,
    net_rates: RateTracker,
    disk_rates: RateTracker,
    tick: u64,
    memory: Option<MemorySnapshot>,
    gpu: Metric<Vec<GpuSnapshot>>,
    temperature: Metric<f32>,
    process_count: Metric<usize>,
    cpu_samples: u64,
    process_samples: u64,
    peak_mhz: u64,
    fps: Option<win::fps::Fps>,
    net: Option<win::net::NetPerProcess>,
    net_prev: HashMap<u32, (u64, u64)>,
    net_at: Option<Instant>,
    latency: Arc<Mutex<Option<f32>>>,
    game: GameSnapshot,
    hogs: HogWatch,
}

impl Collector {
    fn new(latency: Arc<Mutex<Option<f32>>>) -> Result<Self, String> {
        let sys = System::new().map_err(|e| format!("Cannot initialise system provider: {e:?}"))?;
        let fps = win::fps::Fps::start().ok();
        Ok(Self {
            sys,
            networks: Networks::new_with_refreshed_list().ok(),
            disks: Disks::new_with_refreshed_list().ok(),
            gpus: Gpus::new_with_refreshed_list().ok(),
            components: Components::new_with_refreshed_list().ok(),
            pdh: win::pdh::Pdh::new(),
            nvidia: win::nvidia::Nvidia::new(),
            disk_health: HashMap::new(),
            net_rates: RateTracker::default(),
            disk_rates: RateTracker::default(),
            tick: 0,
            memory: None,
            gpu: Metric::missing(Status::Initializing, "", SRC_GPU),
            temperature: Metric::missing(Status::Initializing, "°C", SRC_TEMP),
            process_count: Metric::missing(Status::Initializing, "", SRC_SYS),
            cpu_samples: 0,
            process_samples: 0,
            peak_mhz: 0,
            game: GameSnapshot {
                process: None,
                pid: None,
                fullscreen: false,
                fps: idle_fps(fps.is_some(), "fps"),
                frame_time_ms: idle_fps(fps.is_some(), "ms"),
                low1_fps: idle_fps(fps.is_some(), "fps"),
            },
            fps,
            net: win::net::NetPerProcess::start().ok(),
            net_prev: HashMap::new(),
            net_at: None,
            latency,
            hogs: HogWatch::default(),
        })
    }

    fn due(&self, every: u64) -> bool {
        self.tick % every == 0
    }

    fn cpu(&mut self, now: u64) -> CpuSnapshot {
        self.sys.refresh_cpu_specifics(CpuRefreshKind::nothing().with_usage().with_frequency());
        self.cpu_samples += 1;
        // Usage is a delta between two samples; the first one is meaningless.
        let ready = self.cpu_samples > 1;
        let cpus = self.sys.cpus();
        let usage = if ready {
            Metric::ok(self.sys.global_cpu_usage(), "%", SRC_SYS, now)
        } else {
            Metric::missing(Status::Initializing, "%", SRC_SYS)
        };
        let per_core = if ready {
            Metric::ok(cpus.iter().map(|c| c.usage()).collect(), "%", SRC_SYS, now)
        } else {
            Metric::missing(Status::Initializing, "%", SRC_SYS)
        };
        let (effective, base) = match self.pdh.as_ref().filter(|p| p.collect()) {
            Some(p) => p.cpu_frequency(),
            None => (None, None),
        };
        let frequency_mhz = match effective {
            Some(mhz) => Metric::ok(mhz, "MHz", SRC_FREQ, now),
            None => {
                let f = cpus.first().map(|c| c.frequency()).filter(|f| *f > 0);
                Metric::from_option(f, "MHz", SRC_FREQ_FALLBACK, now, Status::Unsupported)
            }
        };
        if let Some(f) = frequency_mhz.value {
            self.peak_mhz = self.peak_mhz.max(f);
        }
        let thermal_throttling = cpu_throttling(self.temperature.value, usage.value, frequency_mhz.value, base);
        CpuSnapshot {
            thermal_throttling,
            usage_percent: usage,
            per_core_percent: per_core,
            frequency_mhz,
            base_frequency_mhz: Metric::from_option(base, "MHz", SRC_FREQ, now, Status::Unsupported),
            peak_frequency_mhz: Metric::from_option(Some(self.peak_mhz).filter(|p| *p > 0), "MHz", SRC_FREQ, now, Status::Initializing),
            temperature_c: self.temperature.clone(),
        }
    }

    fn refresh_temperature(&mut self, now: u64) {
        // Ryzen die sensor through the PawnIO driver (elevated app); LibreHardwareMonitor if it runs; else ACPI.
        if let Some(t) = win::pawnio::amd_cpu_temperature() {
            self.temperature = Metric::ok(t, "°C", SRC_SMN, now);
            return;
        }
        if let Some(t) = win::wmi_sources::lhm_cpu_temperature() {
            self.temperature = Metric::ok(t, "°C", SRC_LHM, now);
            return;
        }
        // Fallback: ACPI thermal zone. Usually absent on desktops without admin rights or vendor drivers.
        let zone = self.components.as_mut().and_then(|c| {
            c.refresh(true);
            c.iter().filter_map(|x| x.temperature()).filter(|t| t.is_finite() && *t > 0.0).reduce(f32::max)
        });
        let note = if win::pawnio::installed() { NOTE_CPU_TEMP_ADMIN } else { NOTE_CPU_TEMP };
        self.temperature = Metric::from_option(zone, "°C", SRC_TEMP, now, Status::Unsupported).with_note(note);
    }

    fn refresh_memory(&mut self, now: u64) {
        self.sys.refresh_memory_specifics(MemoryRefreshKind::everything());
        let s = &self.sys;
        let total = s.total_memory();
        let commit = win::memory::commit();
        let ok = |v| Metric::ok(v, "B", SRC_SYS, now);
        self.memory = Some(MemorySnapshot {
            total_bytes: ok(total),
            used_bytes: ok(s.used_memory()),
            available_bytes: ok(s.available_memory()),
            usage_percent: if total > 0 {
                Metric::ok(s.used_memory() as f32 / total as f32 * 100.0, "%", SRC_SYS, now)
            } else {
                Metric::missing(Status::Error, "%", SRC_SYS)
            },
            swap_total_bytes: ok(s.total_swap()),
            swap_used_bytes: ok(s.used_swap()),
            committed_bytes: Metric::from_option(commit.map(|c| c.0), "B", SRC_COMMIT, now, Status::Error),
            commit_limit_bytes: Metric::from_option(commit.map(|c| c.1), "B", SRC_COMMIT, now, Status::Error),
        });
    }

    fn refresh_gpus(&mut self, now: u64) {
        self.gpu = match self.gpus.as_mut() {
            None => Metric::missing(Status::Unsupported, "", SRC_GPU),
            Some(g) => {
                g.refresh(true);
                let nv = self.nvidia.as_ref().map(|n| n.read()).unwrap_or_default();
                let kmt = win::kmt::read_all();
                let amd_fans = win::fans::amd_fan_percent();
                // shortcut: PDH adapters are keyed by LUID, not PCI; only attributed when there is exactly one GPU.
                let pdh_mem = if g.len() == 1 { self.pdh.as_ref().and_then(|p| p.gpu_memory()) } else { None };
                let list = g
                    .iter()
                    .map(|gpu| {
                        let pci = gpu.pci();
                        let n = nv.iter().find(|r| r.domain == pci.domain && r.bus == pci.bus && r.device == pci.device);
                        let k = kmt.iter().find(|k| k.bus == pci.bus && k.device == pci.device);
                        let (used, used_src) = match (n.and_then(|r| r.vram_used), &pdh_mem) {
                            (Some(u), _) => (Some(u), SRC_NVML),
                            (None, Some(m)) => (Some(m.dedicated), SRC_PDH_GPU),
                            // A GPU in use never has 0 B dedicated memory in use; 0 means the counter is unavailable.
                            (None, None) => (gpu.used_memory().filter(|m| *m > 0), SRC_GPU),
                        };
                        let sensor = |v: Option<f32>, unit| Metric::from_option(v, unit, SRC_NVML, now, Status::Unsupported).with_note(NOTE_NVIDIA_ONLY);
                        // NVML first; otherwise the vendor-neutral driver reading (AMD, Intel).
                        fn either<T>(nv: Option<T>, kmt: Option<T>, unit: &'static str, now: u64) -> Metric<T> {
                            match (nv, kmt) {
                                (Some(v), _) => Metric::ok(v, unit, SRC_NVML, now),
                                (None, k) => Metric::from_option(k, unit, SRC_KMT, now, Status::Unsupported).with_note(NOTE_DRIVER),
                            }
                        }
                        GpuSnapshot {
                            id: pci.to_string(),
                            model: gpu.model().map(str::to_owned),
                            vendor: gpu.vendor().map(str::to_owned),
                            // First reading is None by design (time-diff based).
                            usage_percent: Metric::from_option(gpu.usage(), "%", SRC_GPU, now, Status::Initializing),
                            vram_used_bytes: Metric::from_option(used, "B", used_src, now, Status::Unsupported),
                            vram_total_bytes: Metric::from_option(n.and_then(|r| r.vram_total).or(gpu.total_memory()), "B", SRC_GPU, now, Status::Unsupported),
                            shared_used_bytes: Metric::from_option(pdh_mem.as_ref().map(|m| m.shared), "B", SRC_PDH_GPU, now, Status::Unsupported)
                                .with_note("Single-GPU systems only for now"),
                            temperature_c: either(n.and_then(|r| r.temperature_c), k.and_then(|k| k.temperature_c), "°C", now),
                            core_clock_mhz: either(n.and_then(|r| r.core_clock_mhz), k.and_then(|k| k.core_clock_mhz), "MHz", now),
                            max_core_clock_mhz: either(n.and_then(|r| r.max_core_clock_mhz), k.and_then(|k| k.max_core_clock_mhz), "MHz", now),
                            memory_clock_mhz: either(n.and_then(|r| r.memory_clock_mhz), k.and_then(|k| k.memory_clock_mhz), "MHz", now),
                            power_watts: sensor(n.and_then(|r| r.power_watts), "W"),
                            fan_percent: match (n.and_then(|r| r.fan_percent), amd_fans.iter().find(|a| a.0 == pci.to_string())) {
                                (None, Some(a)) => Metric::ok(a.1, "%", SRC_ADL, now),
                                (nv, _) => sensor(nv, "%"),
                            },
                            // Only needed when there is no percentage.
                            fan_rpm: either(None, k.filter(|_| n.and_then(|r| r.fan_percent).is_none()).and_then(|k| k.fan_rpm), "RPM", now),
                            thermal_throttling: n.and_then(|r| r.thermal_throttle),
                        }
                    })
                    .collect();
                Metric::ok(list, "", SRC_GPU, now)
            }
        };
    }

    fn network(&mut self, now: u64) -> NetworkSnapshot {
        let Some(nets) = self.networks.as_mut() else {
            return NetworkSnapshot {
                rx_bytes_per_sec: Metric::missing(Status::Unsupported, "B/s", SRC_SYS),
                tx_bytes_per_sec: Metric::missing(Status::Unsupported, "B/s", SRC_SYS),
                adapters: vec![],
                latency_ms: self.latency_metric(now),
            };
        };
        nets.refresh(true);
        let mut list: Vec<_> = nets
            .iter()
            .map(|(name, d)| {
                let meta = (d.mac_address().to_string(), format!("{:?}", d.operational_state()));
                (name.to_string_lossy().into_owned(), d.total_received(), d.total_transmitted(), meta)
            })
            .collect();
        list.sort_by(|a, b| a.0.cmp(&b.0));
        let samples: Vec<_> = list.iter().map(|(n, rx, tx, _)| (n.clone(), *rx, *tx)).collect();
        let rates = self.net_rates.update(&samples, SRC_SYS, now);

        // Total is only valid if every adapter has a valid rate this tick.
        let sum = |pick: fn(&(Metric<f64>, Metric<f64>)) -> &Metric<f64>| -> Metric<f64> {
            let vals: Option<Vec<f64>> = rates.iter().map(|r| pick(r).value).collect();
            match vals {
                Some(v) if !rates.is_empty() => Metric::ok(v.iter().sum(), "B/s", SRC_SYS, now),
                _ => Metric::missing(Status::Initializing, "B/s", SRC_SYS),
            }
        };
        let rx_total = sum(|r| &r.0);
        let tx_total = sum(|r| &r.1);
        NetworkSnapshot {
            latency_ms: self.latency_metric(now),
            rx_bytes_per_sec: rx_total,
            tx_bytes_per_sec: tx_total,
            adapters: list
                .into_iter()
                .zip(rates)
                .map(|((name, rx, tx, (mac, status)), (rx_rate, tx_rate))| AdapterSnapshot {
                    name,
                    mac,
                    status,
                    rx_bytes_per_sec: rx_rate,
                    tx_bytes_per_sec: tx_rate,
                    total_rx_bytes: rx,
                    total_tx_bytes: tx,
                })
                .collect(),
        }
    }

    fn latency_metric(&self, now: u64) -> Metric<f32> {
        let v = self.latency.lock().ok().and_then(|l| *l);
        Metric::from_option(v, "ms", SRC_PING, now, Status::TemporarilyUnavailable).with_note("No internet connection")
    }

    /// Foreground app and its frame rate. Our own windows (e.g. clicking the overlay) keep the last result.
    fn refresh_game(&mut self, now: u64) {
        let Some(fg) = win::system::foreground() else { return };
        if fg.pid == std::process::id() {
            return;
        }
        let stats = self.fps.as_ref().and_then(|f| f.stats(fg.pid));
        let measuring = self.fps.is_some();
        let metric = |pick: fn(&win::fps::FrameStats) -> f32, unit| match &stats {
            Some(s) => Metric::ok(pick(s), unit, SRC_ETW, now),
            None => idle_fps(measuring, unit),
        };
        self.game = GameSnapshot {
            process: self.sys.process(sysinfo::Pid::from_u32(fg.pid)).map(|p| p.name().to_string_lossy().into_owned()),
            pid: Some(fg.pid),
            fullscreen: fg.fullscreen,
            fps: metric(|s| s.fps, "fps"),
            frame_time_ms: metric(|s| s.frame_time_ms, "ms"),
            low1_fps: metric(|s| s.low1_fps, "fps"),
        };
    }

    fn processes(&mut self, now: u64) -> ProcessesSnapshot {
        // Command lines and environment are deliberately never collected (may contain secrets).
        self.sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_cpu().with_memory().with_exe(UpdateKind::OnlyIfNotSet),
        );
        self.process_samples += 1;
        let cpu_ready = self.process_samples > 1;
        let n_cpu = self.sys.cpus().len();
        let net = self.process_net_rates();
        let processes: Vec<ProcessInfo> = self
            .sys
            .processes()
            .values()
            .map(|p| ProcessInfo {
                pid: p.pid().as_u32(),
                parent_pid: p.parent().map(|x| x.as_u32()),
                name: p.name().to_string_lossy().into_owned(),
                cpu_percent: cpu_ready.then(|| normalize_process_cpu(p.cpu_usage(), n_cpu)),
                memory_bytes: Some(p.memory()).filter(|m| *m > 0),
                status: p.status().to_string(),
                start_time: p.start_time(),
                exe: p.exe().map(|e| e.to_string_lossy().into_owned()),
                net_rx_bytes_per_sec: net.as_ref().map(|n| n.get(&p.pid().as_u32()).map_or(0.0, |r| r.0)),
                net_tx_bytes_per_sec: net.as_ref().map(|n| n.get(&p.pid().as_u32()).map_or(0.0, |r| r.1)),
            })
            .collect();
        self.process_count = Metric::ok(processes.len(), "", SRC_SYS, now);
        ProcessesSnapshot { processes, net_per_process: net.is_some(), sampled_at: now }
    }

    /// (download, upload) bytes/s per process since the last call; `None` without the ETW session.
    /// A process missing from the previous totals had no traffic then, so it counts from 0.
    fn process_net_rates(&mut self) -> Option<HashMap<u32, (f64, f64)>> {
        let totals = self.net.as_ref()?.totals(|pid| self.sys.process(sysinfo::Pid::from_u32(pid)).is_some());
        let secs = self.net_at.replace(Instant::now()).map(|t| t.elapsed().as_secs_f64());
        let rates = totals
            .iter()
            .filter_map(|(pid, &(rx, tx))| {
                let (prx, ptx) = self.net_prev.get(pid).copied().unwrap_or_default();
                Some((*pid, (rate(prx, rx, secs?)?, rate(ptx, tx, secs?)?)))
            })
            .collect();
        self.net_prev = totals;
        Some(rates)
    }

    fn disks(&mut self, now: u64) -> Option<DisksSnapshot> {
        // A failed first listing must not leave the app without drives until restart (Storage, Updater).
        if self.disks.is_none() {
            self.disks = Disks::new_with_refreshed_list().ok();
        }
        let disks = self.disks.as_mut()?;
        disks.refresh(true);
        let samples: Vec<_> = disks
            .iter()
            .map(|d| {
                let u = d.usage();
                (d.mount_point().to_string_lossy().into_owned(), u.total_read_bytes, u.total_written_bytes)
            })
            .collect();
        let rates = self.disk_rates.update(&samples, SRC_SYS, now);
        let health = &self.disk_health;
        Some(DisksSnapshot {
            disks: disks
                .iter()
                .zip(rates)
                .map(|(d, (r, w))| {
                    let mount = d.mount_point().to_string_lossy().into_owned();
                    let h = health.get(&mount.chars().take(1).collect::<String>().to_uppercase());
                    let kind = d.kind().to_string();
                    DiskInfo {
                    name: d.name().to_string_lossy().into_owned(),
                    mount_point: mount,
                    file_system: d.file_system().to_string_lossy().into_owned(),
                    // sysinfo can't classify some drives; the Storage API's media type fills the gap.
                    kind: if kind.starts_with("Unknown") { h.and_then(|h| h.media).map_or(kind, str::to_owned) } else { kind },
                    removable: d.is_removable(),
                    health: h.map(|h| h.health.to_owned()),
                    model: h.and_then(|h| h.model.clone()),
                    bus: h.and_then(|h| h.bus).map(str::to_owned),
                    total_bytes: d.total_space(),
                    available_bytes: d.available_space(),
                    read_bytes_per_sec: r,
                    write_bytes_per_sec: w,
                }})
                .collect(),
            sampled_at: now,
        })
    }
}

fn health_rank(h: &str) -> u8 {
    match h {
        "Warning" => 1,
        "Unhealthy" => 2,
        _ => 0,
    }
}

/// One message per drive whose health got worse since the last check (startup counts as "was healthy").
fn health_alerts(prev: &HashMap<String, win::wmi_sources::DiskHealth>, next: &HashMap<String, win::wmi_sources::DiskHealth>, hu: bool) -> Vec<String> {
    let mut out: Vec<String> = next
        .iter()
        .filter(|(letter, d)| health_rank(d.health) > prev.get(*letter).map_or(0, |p| health_rank(p.health)))
        .map(|(letter, d)| {
            if hu {
                let health = match d.health {
                    "Healthy" => "Egészséges",
                    "Warning" => "Figyelmeztetés",
                    "Unhealthy" => "Hibás",
                    h => h,
                };
                format!("A(z) {letter}: meghajtó ({}) állapota: {health}. Készíts biztonsági mentést!", d.model.as_deref().unwrap_or("lemez"))
            } else {
                format!("Drive {letter}: ({}) reports {}. Back up your data.", d.model.as_deref().unwrap_or("disk"), d.health)
            }
        })
        .collect();
    out.sort();
    out
}

fn session_summary(s: &crate::session::GameSession, hu: bool) -> String {
    let mins = (s.ended_at - s.started_at) / 60_000;
    let (played, avg, low) = if hu { ("játékidő", "átlag", "1% mélypont") } else { ("played", "avg", "1% low") };
    let mut parts = vec![format!("{}: {played} {}h {:02}m", s.process, mins / 60, mins % 60)];
    if let Some(f) = s.avg_fps {
        parts.push(format!("{avg} {f:.0} FPS"));
    }
    if let Some(l) = s.low1_fps {
        parts.push(format!("{low} {l:.0}"));
    }
    if let Some(t) = s.cpu_max_temp_c {
        parts.push(format!("CPU max {t:.0} °C"));
    }
    if let Some(t) = s.gpu_max_temp_c {
        parts.push(format!("GPU max {t:.0} °C"));
    }
    parts.join(" · ")
}

fn store(shared: &Shared, f: impl FnOnce(&mut Latest)) {
    if let Ok(mut l) = shared.lock() {
        f(&mut l);
    }
}

pub fn spawn(app: AppHandle, shared: Shared, prefs: SharedPrefs, hist: SharedHistory) {
    std::thread::Builder::new()
        .name("telemetry-collector".into())
        .spawn(move || {
            let latency: Arc<Mutex<Option<f32>>> = Arc::default();
            let l = latency.clone();
            let _ = std::thread::Builder::new().name("ping".into()).spawn(move || loop {
                let v = ping();
                if let Ok(mut x) = l.lock() {
                    *x = v;
                }
                std::thread::sleep(Duration::from_secs(2));
            });
            let mut c = match Collector::new(latency) {
                Ok(c) => c,
                Err(e) => {
                    store(&shared, |l| l.error = Some(e.clone()));
                    let _ = app.emit("telemetry:error", e);
                    return;
                }
            };
            let mut alerts = Alerts::default();
            let mut leaks = LeakWatch::default();
            let mut sessions = crate::session::SessionTracker::default();
            let mut game_mode = crate::gamemode::GameMode::default();
            // Pid of the game the mode was entered for.
            let mut game_mode_on: Option<u32> = None;
            let mut throttle_noted: [Option<u64>; 2] = [None; 2];
            // Set when fullscreen detection opened the overlay, so leaving fullscreen may close it again.
            let mut auto_opened = false;
            loop {
                let started = Instant::now();
                let now = now_ms();

                if c.due(MEMORY_EVERY) { c.refresh_memory(now); }
                if c.due(GPU_EVERY) { c.refresh_gpus(now); }
                if c.due(TEMP_EVERY) { c.refresh_temperature(now); }
                if c.due(GPU_EVERY) {
                    let gpus = c.gpu.value.iter().flatten().filter_map(|g| Some((g.id.clone(), g.temperature_c.value?))).collect();
                    win::fans::tick(c.temperature.value, gpus);
                }
                let p_now = prefs.lock().map(|p| p.clone()).unwrap_or_default();
                let hu = p_now.language == "hu";
                let tr = |en: &'static str, hu_text: &'static str| if hu { hu_text } else { en };
                if c.due(HEALTH_EVERY) {
                    let next = win::wmi_sources::disk_health();
                    for body in health_alerts(&c.disk_health, &next, hu) {
                        let _ = app.notification().builder().title(tr("SystemCore: disk health warning", "SystemCore: lemezhiba-figyelmeztetés")).body(body).show();
                    }
                    c.disk_health = next;
                }
                if c.due(PROCESS_EVERY) {
                    let p = c.processes(now);
                    let own = std::process::id();
                    let samples: Vec<ProcSample> = p
                        .processes
                        .iter()
                        .filter(|x| x.pid > 4 && x.pid != own)
                        .map(|x| ProcSample { pid: x.pid, start_time: x.start_time, name: &x.name, cpu_percent: x.cpu_percent, memory_bytes: x.memory_bytes })
                        .collect();
                    for body in c.hogs.update(c.tick, &samples, &p_now.alerts, hu) {
                        let _ = app.notification().builder().title(tr("SystemCore: heavy program", "SystemCore: erőforrászabáló program")).body(body).show();
                    }
                    if c.due(LEAK_EVERY) {
                        for body in leaks.update(c.tick, &samples, p_now.alerts.leak_enabled, hu) {
                            let _ = app.notification().builder().title(tr("SystemCore: possible memory leak", "SystemCore: lehetséges memóriaszivárgás")).body(body).show();
                        }
                    }
                    store(&shared, |l| l.processes = Some(p.clone()));
                    let _ = app.emit("telemetry:processes", p);
                }
                if c.due(DISK_EVERY) {
                    if let Some(d) = c.disks(now) {
                        store(&shared, |l| l.disks = Some(d.clone()));
                        let _ = app.emit("telemetry:disks", d);
                    }
                }

                if c.game.fullscreen && c.due(2) {
                    if let Some(h) = app.get_webview_window("overlay").and_then(|w| w.hwnd().ok()) {
                        win::system::keep_on_top(h.0 as isize);
                    }
                }
                let was_fullscreen = c.game.fullscreen;
                c.refresh_game(now);
                if p_now.auto_overlay && c.game.fullscreen != was_fullscreen {
                    let open = app.get_webview_window("overlay").is_some();
                    if c.game.fullscreen && !open {
                        auto_opened = crate::commands::overlay(&app, Some(true)).is_ok();
                    } else if !c.game.fullscreen && auto_opened {
                        let _ = crate::commands::overlay(&app, Some(false));
                        auto_opened = false;
                    }
                }

                // Global game mode (any fullscreen app), or a game set to the High performance plan on the Games page.
                let global = p_now.game_mode && c.game.fullscreen;
                let per_game = c.game.process.as_ref().is_some_and(|p| win::game_tweaks::power_games().contains(&p.to_lowercase()));
                let want = global || per_game;
                // A different game in front: leave and re-enter for the new one.
                if game_mode_on.is_some_and(|pid| !want || c.game.pid != Some(pid)) {
                    game_mode.leave();
                    game_mode_on = None;
                }
                if want && game_mode_on.is_none() {
                    if let Some(pid) = c.game.pid {
                        game_mode.enter(pid, global);
                        game_mode_on = Some(pid);
                    }
                }

                let gpu_temp = c.gpu.value.as_ref().and_then(|g| g.first()).and_then(|g| g.temperature_c.value);
                if let Some(s) = sessions.update(now, &c.game, c.temperature.value, gpu_temp) {
                    let _ = app.notification().builder().title(tr("SystemCore: game session", "SystemCore: játékmenet")).body(session_summary(&s, hu)).show();
                    let _ = app.emit("game:session", s);
                }

                let cpu = c.cpu(now);
                let network = c.network(now);
                let snap = SystemSnapshot {
                    cpu,
                    memory: c.memory.clone().expect("memory sampled on tick 0"),
                    gpus: c.gpu.clone(),
                    network,
                    uptime_secs: Metric::from_option(System::uptime().ok(), "s", SRC_SYS, now, Status::Error),
                    process_count: c.process_count.clone(),
                    game: c.game.clone(),
                    sampled_at: now,
                };
                for body in alerts.check(&p_now.alerts, &snap, hu) {
                    let _ = app.notification().builder().title(tr("SystemCore alert", "SystemCore riasztás")).body(body).show();
                }
                let gpu_snap = snap.gpus.value.as_ref().and_then(|g| g.first());
                let throttling = [
                    ("CPU", snap.cpu.thermal_throttling, snap.cpu.temperature_c.value),
                    ("GPU", gpu_snap.and_then(|g| g.thermal_throttling), gpu_snap.and_then(|g| g.temperature_c.value)),
                ];
                for ((name, on, temp), noted) in throttling.into_iter().zip(throttle_noted.iter_mut()) {
                    let quiet = noted.is_some_and(|t| c.tick - t < THROTTLE_NOTE_GAP);
                    if p_now.alerts.throttle_enabled && on == Some(true) && !quiet {
                        *noted = Some(c.tick);
                        let t = temp.map_or(String::new(), |t| format!(" ({t:.0} °C)"));
                        let body = if hu {
                            format!("A(z) {name} lelassítja magát, mert túl meleg{t}. Ellenőrizd a hűtést és a légáramlást.")
                        } else {
                            format!("The {name} is slowing itself down because it is too hot{t}. Check the cooling and airflow.")
                        };
                        let _ = app.notification().builder().title(tr("SystemCore: overheating", "SystemCore: túlmelegedés")).body(body).show();
                    }
                }
                if c.due(history::EVERY_TICKS) {
                    let gpu = snap.gpus.value.as_ref().and_then(|g| g.first());
                    history::push(&hist, history::Point {
                        t: now,
                        cpu: snap.cpu.usage_percent.value,
                        cpu_temp: snap.cpu.temperature_c.value,
                        gpu: gpu.and_then(|g| g.usage_percent.value),
                        gpu_temp: gpu.and_then(|g| g.temperature_c.value),
                        ram: snap.memory.usage_percent.value,
                        rx: snap.network.rx_bytes_per_sec.value.map(|v| v as f32),
                        tx: snap.network.tx_bytes_per_sec.value.map(|v| v as f32),
                        ping: snap.network.latency_ms.value,
                        fps: snap.game.fps.value,
                        app: snap.game.fps.value.and(snap.game.process.clone()),
                    });
                }
                store(&shared, |l| l.system = Some(snap.clone()));
                // Events are latest-value only: the UI replaces state, so no backlog can build up.
                let _ = app.emit("telemetry:system", snap);

                c.tick += 1;
                std::thread::sleep(TICK.saturating_sub(started.elapsed()));
            }
        })
        .expect("failed to start telemetry thread");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health_alerts_only_when_worse() {
        let disk = |health| win::wmi_sources::DiskHealth { health, media: None, model: Some("SSD X".into()), bus: None };
        let map = |h| HashMap::from([("C".to_string(), disk(h))]);
        assert_eq!(health_alerts(&HashMap::new(), &map("Warning"), false), vec!["Drive C: (SSD X) reports Warning. Back up your data."]);
        assert_eq!(
            health_alerts(&HashMap::new(), &map("Warning"), true),
            vec!["A(z) C: meghajtó (SSD X) állapota: Figyelmeztetés. Készíts biztonsági mentést!"]
        );
        assert!(health_alerts(&HashMap::new(), &map("Healthy"), false).is_empty());
        assert!(health_alerts(&map("Warning"), &map("Warning"), false).is_empty());
        assert_eq!(health_alerts(&map("Warning"), &map("Unhealthy"), false).len(), 1);
        assert!(health_alerts(&map("Unhealthy"), &map("Healthy"), false).is_empty());
    }

    #[test]
    fn cpu_throttling_needs_heat() {
        assert_eq!(cpu_throttling(None, Some(100.0), Some(1000), Some(3600)), None, "no temperature: unknown");
        assert_eq!(cpu_throttling(Some(60.0), Some(100.0), Some(1000), Some(3600)), Some(false), "slow but cool: power saving");
        assert_eq!(cpu_throttling(Some(88.0), Some(90.0), Some(2800), Some(3600)), Some(true));
        assert_eq!(cpu_throttling(Some(88.0), Some(90.0), Some(4200), Some(3600)), Some(false), "hot but boosting");
        assert_eq!(cpu_throttling(Some(88.0), Some(10.0), Some(1200), Some(3600)), Some(false), "idle clocks down");
        assert_eq!(cpu_throttling(Some(96.0), None, None, None), Some(true));
    }

    #[test]
    fn rate_from_counters() {
        assert_eq!(rate(1_000, 3_000, 2.0), Some(1_000.0));
        assert_eq!(rate(5, 5, 1.0), Some(0.0));
    }

    #[test]
    fn counter_reset_gives_no_spike() {
        assert_eq!(rate(10_000, 50, 1.0), None);
        assert_eq!(rate(0, 10, 0.0), None);
    }

    #[test]
    fn process_cpu_is_share_of_machine() {
        assert_eq!(normalize_process_cpu(400.0, 8), 50.0);
        assert_eq!(normalize_process_cpu(-1.0, 8), 0.0);
        assert_eq!(normalize_process_cpu(10.0, 0), 10.0);
    }

    #[test]
    fn tracker_initializes_then_reports_and_handles_reset() {
        let mut t = RateTracker::default();
        let first = t.update(&[("eth".into(), 100, 100)], "t", 0);
        assert_eq!(first[0].0.status, Status::Initializing);
        assert_eq!(first[0].0.value, None);
        let second = t.update(&[("eth".into(), 200, 100)], "t", 0);
        assert_eq!(second[0].0.status, Status::Available);
        assert!(second[0].0.value.unwrap() > 0.0);
        let reset = t.update(&[("eth".into(), 5, 100)], "t", 0);
        assert_eq!(reset[0].0.status, Status::TemporarilyUnavailable);
        assert_eq!(reset[0].0.value, None);
    }

    #[test]
    fn metric_serializes_to_contract() {
        let m = Metric::ok(1.5f32, "%", "x", 42);
        let j = serde_json::to_value(&m).unwrap();
        assert_eq!(j["status"], "available");
        assert_eq!(j["sampledAt"], 42);
        let none: Metric<f32> = Metric::missing(Status::TemporarilyUnavailable, "%", "x");
        let j = serde_json::to_value(&none).unwrap();
        assert_eq!(j["value"], serde_json::Value::Null);
        assert_eq!(j["status"], "temporarily_unavailable");
    }
}

