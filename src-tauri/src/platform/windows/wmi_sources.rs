//! WMI-based sources. All run without administrator rights.

use serde::Deserialize;
use std::collections::HashMap;
use wmi::WMIConnection;

/// CPU temperature published by LibreHardwareMonitor (when it is running) under ROOT\LibreHardwareMonitor.
/// Windows exposes no CPU die temperature to user-mode apps on most desktops (Ryzen in particular),
/// and reading it directly needs a kernel driver — which SystemCore deliberately does not install.
pub fn lhm_cpu_temperature() -> Option<f32> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Sensor {
        name: String,
        value: f32,
        parent: String,
    }
    let con = WMIConnection::with_namespace_path(r"ROOT\LibreHardwareMonitor").ok()?;
    let sensors: Vec<Sensor> = con
        .raw_query("SELECT Name, Value, Parent FROM Sensor WHERE SensorType = 'Temperature'")
        .ok()?;
    let cpu: Vec<&Sensor> = sensors.iter().filter(|s| s.parent.contains("cpu") && s.value.is_finite() && s.value > 0.0).collect();
    // Prefer the package / control temperature; fall back to the hottest CPU sensor.
    const PREFERRED: [&str; 4] = ["Core (Tctl/Tdie)", "CPU Package", "Core (Tdie)", "Core (Tctl)"];
    PREFERRED
        .iter()
        .find_map(|p| cpu.iter().find(|s| s.name == *p).map(|s| s.value))
        .or_else(|| cpu.iter().map(|s| s.value).reduce(f32::max))
}

pub struct DiskHealth {
    pub health: &'static str,
    pub media: Option<&'static str>,
    pub model: Option<String>,
    /// How the disk is attached: "NVMe", "SATA", "USB", ...
    pub bus: Option<&'static str>,
}

/// Drive letter (e.g. "C") → health/media type of the physical disk behind it (Storage Management API).
pub fn disk_health() -> HashMap<String, DiskHealth> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Partition {
        drive_letter: Option<String>,
        disk_number: Option<u32>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct PhysicalDisk {
        device_id: Option<String>,
        media_type: Option<u16>,
        health_status: Option<u16>,
        friendly_name: Option<String>,
        spindle_speed: Option<u32>,
        bus_type: Option<u16>,
    }
    let Ok(con) = WMIConnection::with_namespace_path(r"ROOT\Microsoft\Windows\Storage") else { return HashMap::new() };
    let parts: Vec<Partition> = con.raw_query("SELECT DriveLetter, DiskNumber FROM MSFT_Partition").unwrap_or_default();
    let disks: Vec<PhysicalDisk> =
        con.raw_query("SELECT DeviceId, MediaType, HealthStatus, FriendlyName, SpindleSpeed, BusType FROM MSFT_PhysicalDisk").unwrap_or_default();

    parts
        .into_iter()
        .filter_map(|p| {
            let letter = p.drive_letter?.chars().next().filter(|c| c.is_ascii_alphabetic())?;
            let number = p.disk_number?.to_string();
            let disk = disks.iter().find(|d| d.device_id.as_deref() == Some(number.as_str()))?;
            let health = match disk.health_status {
                Some(0) => "Healthy",
                Some(1) => "Warning",
                Some(2) => "Unhealthy",
                _ => "Unknown",
            };
            let media = match disk.media_type {
                Some(3) => Some("HDD"),
                Some(4) => Some("SSD"),
                Some(5) => Some("SCM"),
                // Older drives report "unspecified"; a real spindle speed (not 0 / unknown 0xFFFFFFFF) means HDD.
                _ => disk.spindle_speed.filter(|s| *s > 0 && *s != u32::MAX).map(|_| "HDD"),
            };
            Some((letter.to_string(), DiskHealth { health, media, model: disk.friendly_name.clone(), bus: disk.bus_type.and_then(bus_name) }))
        })
        .collect()
}

/// MSFT_PhysicalDisk.BusType: how the disk is attached.
fn bus_name(code: u16) -> Option<&'static str> {
    Some(match code {
        1 => "SCSI",
        3 => "ATA",
        6 => "Fibre Channel",
        7 => "USB",
        8 => "RAID",
        9 => "iSCSI",
        10 => "SAS",
        11 => "SATA",
        12 => "SD card",
        13 => "MMC",
        14 | 15 => "Virtual",
        16 => "Storage Spaces",
        17 => "NVMe",
        18 => "SCM",
        19 => "UFS",
        _ => return None,
    })
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MemoryModule {
    pub slot: Option<String>,
    pub capacity_bytes: Option<u64>,
    pub speed_mts: Option<u32>,
    pub configured_speed_mts: Option<u32>,
    pub kind: Option<&'static str>,
    pub manufacturer: Option<String>,
    pub part_number: Option<String>,
}

/// Installed RAM modules (SMBIOS via Win32_PhysicalMemory). Serial numbers are not read.
pub fn memory_modules() -> Vec<MemoryModule> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Module {
        device_locator: Option<String>,
        capacity: Option<u64>,
        speed: Option<u32>,
        configured_clock_speed: Option<u32>,
        #[serde(rename = "SMBIOSMemoryType")]
        smbios_memory_type: Option<u32>,
        manufacturer: Option<String>,
        part_number: Option<String>,
    }
    let Ok(con) = WMIConnection::new() else { return vec![] };
    let rows: Vec<Module> = con
        .raw_query("SELECT DeviceLocator, Capacity, Speed, ConfiguredClockSpeed, SMBIOSMemoryType, Manufacturer, PartNumber FROM Win32_PhysicalMemory")
        .unwrap_or_default();
    let clean = |s: Option<String>| s.map(|x| x.trim().to_owned()).filter(|x| !x.is_empty() && x != "Unknown");
    rows.into_iter()
        .map(|m| MemoryModule {
            slot: clean(m.device_locator),
            capacity_bytes: m.capacity.filter(|c| *c > 0),
            speed_mts: m.speed.filter(|s| *s > 0),
            configured_speed_mts: m.configured_clock_speed.filter(|s| *s > 0),
            kind: match m.smbios_memory_type {
                Some(24) => Some("DDR3"),
                Some(26) => Some("DDR4"),
                Some(34) => Some("DDR5"),
                _ => None,
            },
            manufacturer: ram_vendor(m.manufacturer.as_deref(), clean(m.part_number.clone()).as_deref()),
            part_number: clean(m.part_number),
        })
        .collect()
}

/// "GPU name · driver version" for every display adapter (Win32_VideoController), for change tracking.
pub fn gpu_drivers() -> Vec<String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Controller {
        name: Option<String>,
        driver_version: Option<String>,
    }
    let Ok(con) = WMIConnection::new() else { return vec![] };
    let rows: Vec<Controller> = con.raw_query("SELECT Name, DriverVersion FROM Win32_VideoController").unwrap_or_default();
    rows.into_iter()
        .filter_map(|c| Some(format!("{} · {}", c.name?.trim(), c.driver_version?.trim())))
        .collect()
}

/// RAM maker from what SMBIOS gives: often a JEDEC id ("04CD", "0x029E", "80AD000080AD") or nothing,
/// then the part number's prefix names the brand ("F4-3200C16-8GVKB" is G.Skill).
pub fn ram_vendor(manufacturer: Option<&str>, part_number: Option<&str>) -> Option<String> {
    // JEDEC JEP106: (bank - 1, id without parity bit). The parity bit (0x80) varies between BIOSes.
    const JEDEC: [((u8, u8), &str); 9] = [
        ((0, 0x2C), "Micron"),
        ((0, 0x4E), "Samsung"),
        ((0, 0x2D), "SK Hynix"),
        ((1, 0x18), "Kingston"),
        ((2, 0x1E), "Corsair"),
        ((4, 0x4D), "G.Skill"),
        ((4, 0x4B), "ADATA"),
        ((5, 0x1B), "Crucial"),
        ((4, 0x6F), "TeamGroup"),
    ];
    const PARTS: [(&str, &str); 23] = [
        ("F3-", "G.Skill"), ("F4-", "G.Skill"), ("F5-", "G.Skill"),
        ("CM", "Corsair"),
        ("KF", "Kingston"), ("KHX", "Kingston"), ("KVR", "Kingston"), ("KCP", "Kingston"), ("ACR", "Kingston"),
        ("BL", "Crucial"), ("CT", "Crucial"),
        ("TEAM", "TeamGroup"), ("TF", "TeamGroup"), ("TLZ", "TeamGroup"), ("TED", "TeamGroup"), ("FF", "TeamGroup"),
        ("PV", "Patriot"), ("PSD", "Patriot"),
        ("AX", "ADATA"), ("AD", "ADATA"),
        ("M3", "Samsung"), ("M4", "Samsung"),
        ("HM", "SK Hynix"),
    ];
    let m = manufacturer.map(str::trim).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("unknown"));
    if let Some(m) = m {
        let hex = m.trim_start_matches("0x").trim_start_matches("0X");
        if hex.len() >= 4 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
            if let (Some(bank), Some(id)) = (byte(0), byte(2)) {
                // Most BIOSes put the bank first; some swap the bytes ("CE00").
                let found = [(bank & 0x7F, id & 0x7F), (id & 0x7F, bank & 0x7F)]
                    .iter()
                    .find_map(|k| JEDEC.iter().find(|(j, _)| j == k).map(|(_, n)| *n));
                if let Some(name) = found {
                    return Some(name.into());
                }
            }
        } else {
            return Some(m.to_string());
        }
    }
    let part = part_number.map(|p| p.trim().to_uppercase())?;
    PARTS.iter().find(|(prefix, _)| part.starts_with(prefix)).map(|(_, n)| n.to_string())
}

/// One network adapter as Windows shows it in Settings > Network.
#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NetAdapter {
    pub name: String,
    pub description: Option<String>,
    pub mac: String,
    /// "ethernet", "wifi", "bluetooth", "mobile" or "other".
    pub kind: &'static str,
    pub virtual_adapter: bool,
    pub connected: bool,
    /// Link speed in bits per second, while connected.
    pub speed_bps: Option<u64>,
    /// Carries the default route: the internet goes through this one.
    pub internet: bool,
    #[serde(skip)]
    pub interface_index: u32,
}

/// Network adapters with type and state (MSFT_NetAdapter); None when WMI cannot answer.
pub fn network_adapters() -> Option<Vec<NetAdapter>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Row {
        name: String,
        interface_description: Option<String>,
        /// MAC without separators ("D843AE48D017"); Get-NetAdapter's MacAddress is a PowerShell-only alias.
        permanent_address: Option<String>,
        ndis_physical_medium: Option<u32>,
        media_connect_state: Option<u32>,
        speed: Option<u64>,
        interface_index: Option<u32>,
        #[serde(rename = "Virtual")]
        is_virtual: Option<bool>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Route {
        interface_index: u32,
        route_metric: Option<u32>,
    }
    let con = WMIConnection::with_namespace_path(r"ROOT\StandardCimv2").ok()?;
    let rows: Vec<Row> = con
        .raw_query("SELECT Name, InterfaceDescription, PermanentAddress, NdisPhysicalMedium, MediaConnectState, Speed, InterfaceIndex, Virtual FROM MSFT_NetAdapter")
        .map_err(|e| eprintln!("MSFT_NetAdapter: {e}"))
        .ok()?;
    let routes: Vec<Route> = con.raw_query("SELECT InterfaceIndex, RouteMetric FROM MSFT_NetRoute WHERE DestinationPrefix = '0.0.0.0/0'").unwrap_or_default();
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct IpInterface {
        interface_index: u32,
        interface_metric: Option<u32>,
    }
    let ip: Vec<IpInterface> = con.raw_query("SELECT InterfaceIndex, InterfaceMetric FROM MSFT_NetIPInterface WHERE AddressFamily = 2").unwrap_or_default();
    let connected = |r: &Row| r.media_connect_state == Some(1);
    // Windows picks the default route with the lowest route metric + interface metric (IPv4; IPv6 is rarely the only way out).
    let metric = |rt: &Route| {
        let iface = ip.iter().find(|i| i.interface_index == rt.interface_index).and_then(|i| i.interface_metric).unwrap_or(0);
        rt.route_metric.unwrap_or(u32::MAX / 2).saturating_add(iface)
    };
    let internet = routes
        .iter()
        .filter(|rt| rows.iter().any(|r| r.interface_index == Some(rt.interface_index) && connected(r)))
        .min_by_key(|rt| metric(rt))
        .map(|rt| rt.interface_index);
    let mut out: Vec<NetAdapter> = rows
        .iter()
        .map(|r| NetAdapter {
            name: r.name.clone(),
            description: r.interface_description.clone().filter(|d| !d.trim().is_empty()),
            mac: mac(r.permanent_address.as_deref().unwrap_or_default()),
            kind: match r.ndis_physical_medium {
                Some(9) => "wifi",
                Some(14) => "ethernet",
                Some(10) => "bluetooth",
                Some(8) => "mobile",
                _ => "other",
            },
            virtual_adapter: r.is_virtual.unwrap_or(false),
            connected: connected(r),
            speed_bps: r.speed.filter(|s| *s > 0 && connected(r)),
            internet: internet.is_some() && r.interface_index == internet,
            interface_index: r.interface_index.unwrap_or(0),
        })
        .collect();
    // Internet first, then connected, then the rest; physical before virtual.
    out.sort_by_key(|a| (!a.internet, !a.connected, a.virtual_adapter, a.name.to_lowercase()));
    Some(out)
}

/// Headsets among Windows' audio devices: "Headphones (G435 Wireless Gaming Headset)" -> "G435 Wireless Gaming Headset".
/// Catches wireless and Bluetooth headsets that have no named HID collection.
pub fn audio_headsets() -> Vec<String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Endpoint {
        name: Option<String>,
    }
    let Ok(con) = WMIConnection::new() else { return vec![] };
    let rows: Vec<Endpoint> = con.raw_query("SELECT Name FROM Win32_PnPEntity WHERE PNPClass = 'AudioEndpoint'").unwrap_or_default();
    let mut out: Vec<String> = Vec::new();
    for name in rows.into_iter().filter_map(|r| r.name) {
        if let Some(device) = headset_name(&name) {
            if !out.iter().any(|o| o.eq_ignore_ascii_case(&device)) {
                out.push(device);
            }
        }
    }
    out
}

fn headset_name(endpoint: &str) -> Option<String> {
    let lower = endpoint.to_lowercase();
    if !["headset", "headphone", "earphone", "earbud"].iter().any(|w| lower.contains(w)) {
        return None;
    }
    // The device is in the parentheses; Bluetooth adds a "Hands-Free" profile twin of the same headset.
    let inner = endpoint.split_once('(').and_then(|(_, r)| r.rsplit_once(')')).map(|(i, _)| i).unwrap_or(endpoint);
    let clean = inner.replace("Hands-Free AG Audio", "").replace("Hands-Free", "").replace("Stereo", "");
    let clean = clean.trim();
    // Generic names ("Realtek High Definition Audio") say nothing about the headset itself.
    (!clean.is_empty() && !clean.to_lowercase().contains("high definition audio") && !clean.to_lowercase().contains("realtek")).then(|| clean.to_string())
}

/// "D843AE48D017" -> "D8:43:AE:48:D0:17"; anything else is shown as Windows gave it.
fn mac(raw: &str) -> String {
    let raw = raw.trim();
    if raw.len() != 12 || !raw.chars().all(|c| c.is_ascii_hexdigit()) {
        return raw.to_string();
    }
    raw.as_bytes().chunks(2).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join(":")
}

/// SMBIOS text fields hold vendor placeholders when the board maker left them empty.
pub fn smbios_text(s: Option<String>) -> Option<String> {
    const PLACEHOLDERS: [&str; 12] = [
        "default string", "to be filled by o.e.m.", "to be filled by oem", "system product name", "system manufacturer", "system version",
        "base board version", "not applicable", "not specified", "none", "x.x", "o.e.m.",
    ];
    s.map(|x| x.trim().to_string())
        .filter(|x| !x.is_empty() && !PLACEHOLDERS.contains(&x.to_lowercase().as_str()) && x.chars().any(|c| c.is_alphanumeric()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ram_maker_from_jedec_id_or_part_number() {
        assert_eq!(ram_vendor(Some("04CD"), None).as_deref(), Some("G.Skill"));
        assert_eq!(ram_vendor(Some("0x029E"), None).as_deref(), Some("Corsair"));
        assert_eq!(ram_vendor(Some("80AD000080AD"), None).as_deref(), Some("SK Hynix"));
        assert_eq!(ram_vendor(Some("CE00000000000000"), None).as_deref(), Some("Samsung"), "swapped bytes");
        assert_eq!(ram_vendor(Some("Kingston"), Some("KF432C16BB/8")).as_deref(), Some("Kingston"), "a name stays");
        assert_eq!(ram_vendor(Some("Unknown"), Some("F4-3200C16-8GVKB")).as_deref(), Some("G.Skill"));
        assert_eq!(ram_vendor(None, Some("CMK16GX4M2B3200C16")).as_deref(), Some("Corsair"));
        assert_eq!(ram_vendor(Some("0000"), Some("BLS8G4D30AESBK")).as_deref(), Some("Crucial"), "unknown id: part number");
        assert_eq!(ram_vendor(Some("Unknown"), Some("TEAMGROUP-UD4-4000")).as_deref(), Some("TeamGroup"));
        assert_eq!(ram_vendor(None, Some("XYZ123")), None);
        assert_eq!(ram_vendor(None, None), None);
    }

    #[test]
    fn headset_names_from_audio_endpoints() {
        assert_eq!(headset_name("Headphones (G435 Wireless Gaming Headset)").as_deref(), Some("G435 Wireless Gaming Headset"));
        assert_eq!(headset_name("Headset (WH-1000XM4 Hands-Free AG Audio)").as_deref(), Some("WH-1000XM4"));
        assert_eq!(headset_name("Headphones (Realtek(R) Audio)"), None);
        assert_eq!(headset_name("Speakers (G435 Wireless Gaming Headset)").as_deref(), Some("G435 Wireless Gaming Headset"));
        assert_eq!(headset_name("Speakers (Realtek High Definition Audio)"), None);
    }

    #[test]
    fn formats_mac() {
        assert_eq!(mac("D843AE48D017"), "D8:43:AE:48:D0:17");
        assert_eq!(mac(""), "");
    }

    #[test]
    fn smbios_placeholders_are_dropped() {
        assert_eq!(smbios_text(Some("Default string".into())), None);
        assert_eq!(smbios_text(Some("  ".into())), None);
        assert_eq!(smbios_text(Some("x.x".into())), None);
        assert_eq!(smbios_text(Some("-".into())), None);
        assert_eq!(smbios_text(Some("Rev 1.0".into())).as_deref(), Some("Rev 1.0"));
    }

    /// `cargo test net_probe -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn net_probe() {
        for a in network_adapters().unwrap_or_default() {
            println!("{} [{}] {:?} connected={} internet={} virtual={} speed={:?}", a.name, a.kind, a.description, a.connected, a.internet, a.virtual_adapter, a.speed_bps);
        }
        for m in memory_modules() {
            println!("dimm {:?} {:?}", m.manufacturer, m.part_number);
        }
    }
}
