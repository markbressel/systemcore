//! Fan curves (Cooling page): five points of temperature -> speed, like a BIOS fan curve. One curve per group:
//! each graphics card, the processor cooler (its motherboard headers) and all case fans (the other headers).
//! - AMD Radeon RX 5000 and newer: the curve goes into the driver (ADL Overdrive8), which runs it itself.
//! - NVIDIA (NVML, administrator) and motherboard headers (ITE Super I/O through PawnIO, administrator): SystemCore
//!   runs the curve, `tick` sets the speed from the temperature every couple of seconds.
//!
//! Safety: speeds below `FLOOR` are refused; at `HOT_C` a software curve goes to full speed and an AMD card goes
//! back to the driver's own curve; without a temperature reading a fan goes back to automatic; everything goes back
//! to automatic on reset and when SystemCore quits (`reset_all`).

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};

use nvml_wrapper::error::NvmlError;
use nvml_wrapper::Nvml;
use serde::{Deserialize, Serialize};
use windows::core::{s, PCSTR};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryA};

use super::gpu_rgb::{adl_alloc, AdapterInfoX2, AdlCreate, AdlInfoX4};

/// Lowest curve speed: below this a loaded part can heat up faster than the curve reacts.
pub const FLOOR: u32 = 30;
/// Temperature at which a software curve runs the fan at full speed and an AMD card gets its driver curve back.
pub const HOT_C: f32 = 88.0;
/// Temperature range for software curves.
const TEMP_RANGE: (u32, u32) = (20, 100);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub temp: u32,
    pub percent: u32,
}
pub type Curve = [Point; 5];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub name: String,
    pub rpm: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Fan {
    /// A graphics card: its telemetry GPU id ("0000:03:00.0"); motherboard groups: "cpu" and "case".
    pub id: String,
    pub name: String,
    /// "gpu", "cpu" or "case".
    pub kind: &'static str,
    pub min_percent: u32,
    pub max_percent: u32,
    pub min_temp: u32,
    pub max_temp: u32,
    /// Motherboard groups: every header the curve drives (connected or not).
    pub headers: Vec<String>,
    /// Motherboard groups: the headers that report a speed. Several fans on one header (splitter, hub) show as one.
    pub members: Vec<Member>,
    /// The curve SystemCore runs; None while the driver / BIOS controls the fans.
    pub curve: Option<Curve>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FanList {
    pub fans: Vec<Fan>,
    /// Why motherboard fans are missing (not elevated, unsupported chip...).
    pub case_error: Option<String>,
}

#[derive(Clone)]
enum Target {
    Amd(AmdCard),
    Nvidia(u32),
    Header(usize),
}

struct Active {
    kind: &'static str,
    targets: Vec<Target>,
    curve: Curve,
    /// Speed last written by a software curve; None: automatic.
    applied: Option<u32>,
}

/// Serializes every driver call and holds the curves SystemCore runs, by fan id.
fn state() -> &'static Mutex<HashMap<String, Active>> {
    static S: OnceLock<Mutex<HashMap<String, Active>>> = OnceLock::new();
    S.get_or_init(Default::default)
}

/// Latest temperatures from the collector: CPU, then (GPU id, °C).
fn temps() -> &'static Mutex<(Option<f32>, Vec<(String, f32)>)> {
    static T: OnceLock<Mutex<(Option<f32>, Vec<(String, f32)>)>> = OnceLock::new();
    T.get_or_init(Default::default)
}

fn pci_id(domain: u32, bus: u32, device: u32, function: u32) -> String {
    format!("{domain:04x}:{bus:02x}:{device:02x}.{function}")
}

// ---- AMD: ADL Overdrive8 (adl_structures.h / adl_defines.h) ----

const OD8_FAN_ZERORPM_CONTROL: usize = 15;
const OD8_FAN_CURVE_TEMPERATURE_1: usize = 19; // then SPEED_1 = 20 ... TEMPERATURE_5 = 27, SPEED_5 = 28
const fn curve_temp(i: usize) -> usize {
    OD8_FAN_CURVE_TEMPERATURE_1 + 2 * i
}
const fn curve_speed(i: usize) -> usize {
    curve_temp(i) + 1
}
/// We only ask the driver for setting ids 0..=SPEED_5.
const COUNT: usize = curve_speed(4) + 1;
// Room for the driver's own OD8_COUNT should it write past the count we pass.
const SLACK: usize = 256;
// ADLOD8FeatureControl bits; each init entry carries the bit of the feature it belongs to.
const CAP_ZERO_RPM: i32 = 1 << 9;
const CAP_FAN_CURVE: i32 = 1 << 13;

/// One ADLOD8SingleInitSetting. Field order checked on an RX 7700 XT: {feature, min, max, default}.
#[derive(Clone, Copy, Debug)]
struct Od8Init {
    feature_id: i32,
    min: i32,
    max: i32,
    default: i32,
}

// The fixed-size calls: the X2 variants answer ADL_ERR_NULL_POINTER on current drivers (Adrenalin 25.x).
type OdCaps = unsafe extern "C" fn(*mut c_void, i32, *mut i32, *mut i32, *mut i32) -> i32;
// ADLOD8InitSetting* { count, capabilities, [feature, min, max, default] }
type Od8InitGet = unsafe extern "C" fn(*mut c_void, i32, *mut i32) -> i32;
// ADLOD8CurrentSetting* { count, [value] }
type Od8CurGet = unsafe extern "C" fn(*mut c_void, i32, *mut i32) -> i32;
// ADLOD8SetSetting* { count, [value, requested, reset] }, ADLOD8CurrentSetting*
type Od8Set = unsafe extern "C" fn(*mut c_void, i32, *mut i32, *mut i32) -> i32;

struct Adl {
    ctx: *mut c_void,
    info: AdlInfoX4,
    caps: OdCaps,
    init: Od8InitGet,
    cur: Od8CurGet,
    set: Od8Set,
}
// Own ADL context, only used while `state()` is locked.
unsafe impl Send for Adl {}
unsafe impl Sync for Adl {}

fn adl() -> Option<&'static Adl> {
    static API: OnceLock<Option<Adl>> = OnceLock::new();
    API.get_or_init(|| unsafe {
        let dll = LoadLibraryA(s!("atiadlxx.dll")).ok()?;
        let proc = |name: PCSTR| GetProcAddress(dll, name);
        let create: AdlCreate = std::mem::transmute(proc(s!("ADL2_Main_Control_Create"))?);
        let mut ctx = std::ptr::null_mut();
        if create(adl_alloc, 1, &mut ctx) != 0 {
            return None;
        }
        Some(Adl {
            ctx,
            info: std::mem::transmute(proc(s!("ADL2_Adapter_AdapterInfoX4_Get"))?),
            caps: std::mem::transmute(proc(s!("ADL2_Overdrive_Caps"))?),
            init: std::mem::transmute(proc(s!("ADL2_Overdrive8_Init_Setting_Get"))?),
            cur: std::mem::transmute(proc(s!("ADL2_Overdrive8_Current_Setting_Get"))?),
            set: std::mem::transmute(proc(s!("ADL2_Overdrive8_Setting_Set"))?),
        })
    })
    .as_ref()
}

// ADL reports AMD's PCI vendor id 0x1002 as the decimal number 1002 (AMDVENDORID in the SDK samples).
fn is_amd(vendor_id: i32) -> bool {
    vendor_id == 1002 || vendor_id == 0x1002
}

#[derive(Clone)]
struct AmdCard {
    index: i32,
    id: String,
    name: String,
    init: Vec<Od8Init>,
    zero_rpm: bool,
}

/// The driver's table really has a five-point fan curve in percent (guards against a wrong id table).
fn curve_ok(caps: i32, init: &[Od8Init]) -> bool {
    caps & CAP_FAN_CURVE != 0
        && init.len() >= COUNT
        && (0..5).all(|i| {
            let (t, s) = (init[curve_temp(i)], init[curve_speed(i)]);
            t.feature_id == CAP_FAN_CURVE
                && s.feature_id == CAP_FAN_CURVE
                && s.min >= 0
                && s.min < s.max
                && s.max <= 100
                && t.min < t.max
                && (40..=120).contains(&t.max)
        })
}

fn amd_cards(api: &Adl) -> Vec<AmdCard> {
    let (mut n, mut list) = (0i32, std::ptr::null_mut::<AdapterInfoX2>());
    if unsafe { (api.info)(api.ctx, -1, &mut n, &mut list) } != 0 || list.is_null() {
        return vec![];
    }
    let adapters = unsafe { std::slice::from_raw_parts(list, n.clamp(0, 256) as usize) };
    let mut seen_bus = std::collections::HashSet::new();
    adapters
        .iter()
        .filter(|a| is_amd(a.vendor_id) && seen_bus.insert(a.bus_number)) // one entry per physical card
        .filter_map(|a| {
            let (mut supported, mut enabled, mut version) = (0, 0, 0);
            let caps = unsafe { (api.caps)(api.ctx, a.adapter_index, &mut supported, &mut enabled, &mut version) };
            if caps != 0 || supported == 0 || version != 8 {
                return None;
            }
            let mut buf = vec![0i32; 2 + 4 * (COUNT + SLACK)];
            buf[0] = COUNT as i32;
            if unsafe { (api.init)(api.ctx, a.adapter_index, buf.as_mut_ptr()) } != 0 {
                return None;
            }
            let init: Vec<Od8Init> = buf[2..2 + 4 * COUNT].chunks(4).map(|c| Od8Init { feature_id: c[0], min: c[1], max: c[2], default: c[3] }).collect();
            if !curve_ok(buf[1], &init) {
                return None;
            }
            let name = &a.adapter_name[..a.adapter_name.iter().position(|&b| b == 0).unwrap_or(256)];
            Some(AmdCard {
                index: a.adapter_index,
                id: pci_id(0, a.bus_number as u32, a.device_number as u32, a.function_number as u32),
                name: String::from_utf8_lossy(name).trim().to_owned(),
                zero_rpm: buf[1] & CAP_ZERO_RPM != 0 && init[OD8_FAN_ZERORPM_CONTROL].feature_id == CAP_ZERO_RPM && init[OD8_FAN_ZERORPM_CONTROL].max >= 1,
                init,
            })
        })
        .collect()
}

fn amd_current(api: &Adl, card: &AmdCard) -> Result<Vec<i32>, String> {
    let mut buf = vec![0i32; 1 + COUNT + SLACK];
    buf[0] = COUNT as i32;
    let status = unsafe { (api.cur)(api.ctx, card.index, buf.as_mut_ptr()) };
    if status != 0 {
        return Err(format!("Could not read the card's fan settings (ADL {status})"));
    }
    Ok(buf[1..1 + COUNT].to_vec())
}

/// Some(curve): the driver runs this curve (zero-RPM off, so the curve holds); None: the driver's defaults.
fn amd_apply(api: &Adl, card: &AmdCard, curve: Option<&Curve>) -> Result<(), String> {
    let n = COUNT;
    let cur = amd_current(api, card)?;
    let mut set = vec![0i32; 1 + 3 * (n + SLACK)];
    set[0] = n as i32;
    for (i, v) in cur.iter().take(n).enumerate() {
        set[1 + 3 * i] = *v;
    }
    let mut request = |id: usize, value: i32, reset: bool| {
        set[1 + 3 * id] = value;
        set[2 + 3 * id] = 1;
        set[3 + 3 * id] = reset as i32;
    };
    match curve {
        Some(c) => {
            for (i, p) in c.iter().enumerate() {
                request(curve_temp(i), p.temp as i32, false);
                request(curve_speed(i), p.percent as i32, false);
            }
            if card.zero_rpm {
                request(OD8_FAN_ZERORPM_CONTROL, 0, false);
            }
        }
        None => {
            for id in (0..5).flat_map(|i| [curve_temp(i), curve_speed(i)]) {
                request(id, card.init[id].default, false);
            }
            if card.zero_rpm {
                request(OD8_FAN_ZERORPM_CONTROL, card.init[OD8_FAN_ZERORPM_CONTROL].default, false);
            }
        }
    }
    let mut out = vec![0i32; 1 + n + SLACK];
    out[0] = n as i32;
    let status = unsafe { (api.set)(api.ctx, card.index, set.as_mut_ptr(), out.as_mut_ptr()) };
    if status != 0 {
        return Err(format!("The graphics driver refused the fan setting (ADL {status})"));
    }
    if let Some(c) = curve {
        let now = amd_current(api, card)?;
        if c.iter().enumerate().any(|(i, p)| now.get(curve_speed(i)) != Some(&(p.percent as i32)) || now.get(curve_temp(i)) != Some(&(p.temp as i32))) {
            return Err("The graphics driver did not take the fan curve".into());
        }
    }
    Ok(())
}

// ---- AMD fan speed in percent: the driver's performance log (ADL PMLog) ----

/// ADL_PMLOG_FAN_PERCENTAGE (adl_defines.h). Checked on an RX 7700 XT: a plain percentage (34 at 1405 RPM).
const PMLOG_FAN_PERCENTAGE: i32 = 15;

type PmCreate = unsafe extern "C" fn(*mut c_void, i32, *mut *mut c_void) -> i32;
// ADL2_Overdrive8_PMLog_ShareMemory_Start(ctx, adapter, sample ms, sensor count, sensors, &device, &memory, option)
type PmStart = unsafe extern "C" fn(*mut c_void, i32, i32, i32, *mut i32, *mut *mut c_void, *mut *mut c_void, i32) -> i32;
// ..._Read(ctx, adapter, sensor count, sensors, &memory, ADLPMLogDataOutput* { size, [supported, value] x 256 })
type PmRead = unsafe extern "C" fn(*mut c_void, i32, i32, *mut i32, *mut *mut c_void, *mut i32) -> i32;

struct PmLog {
    read: PmRead,
    /// (telemetry GPU id, adapter index, shared memory) per card that started logging.
    cards: Vec<(String, i32, *mut c_void)>,
}
// The shared memory pointers are only used behind the mutex.
unsafe impl Send for PmLog {}

/// Started once: listing cards through ADL allocates memory it never frees, so it is not repeated per reading.
// shortcut: logging is never stopped (the driver ends it with the process); a hot-plugged card is not picked up.
fn pmlog() -> Option<&'static Mutex<PmLog>> {
    static P: OnceLock<Option<Mutex<PmLog>>> = OnceLock::new();
    P.get_or_init(|| unsafe {
        let api = adl()?;
        let dll = LoadLibraryA(s!("atiadlxx.dll")).ok()?;
        let create: PmCreate = std::mem::transmute(GetProcAddress(dll, s!("ADL2_Device_PMLog_Device_Create"))?);
        let start: PmStart = std::mem::transmute(GetProcAddress(dll, s!("ADL2_Overdrive8_PMLog_ShareMemory_Start"))?);
        let read: PmRead = std::mem::transmute(GetProcAddress(dll, s!("ADL2_Overdrive8_PMLog_ShareMemory_Read"))?);
        let mut sensors = [PMLOG_FAN_PERCENTAGE, 0];
        let cards = amd_cards(api)
            .into_iter()
            .filter_map(|c| {
                let (mut dev, mut mem) = (std::ptr::null_mut(), std::ptr::null_mut());
                (create(api.ctx, c.index, &mut dev) == 0 && start(api.ctx, c.index, 1000, 1, sensors.as_mut_ptr(), &mut dev, &mut mem, 0) == 0 && !mem.is_null())
                    .then_some((c.id, c.index, mem))
            })
            .collect::<Vec<_>>();
        (!cards.is_empty()).then(|| Mutex::new(PmLog { read, cards }))
    })
    .as_ref()
}

/// Fan speed in percent of each AMD card (telemetry GPU id, %); empty without an AMD card or driver support.
pub fn amd_fan_percent() -> Vec<(String, f32)> {
    let Some(p) = pmlog() else { return vec![] };
    let api = adl().expect("pmlog needs adl");
    let mut p = p.lock().unwrap_or_else(|e| e.into_inner());
    let read = p.read;
    p.cards
        .iter_mut()
        .filter_map(|(id, index, mem)| {
            let mut sensors = [PMLOG_FAN_PERCENTAGE, 0];
            let mut out = vec![0i32; 1 + 2 * 256];
            out[0] = (out.len() * 4) as i32;
            let ok = unsafe { read(api.ctx, *index, 1, sensors.as_mut_ptr(), mem, out.as_mut_ptr()) } == 0;
            let (supported, value) = (out[1 + 2 * PMLOG_FAN_PERCENTAGE as usize], out[2 + 2 * PMLOG_FAN_PERCENTAGE as usize]);
            (ok && supported != 0 && (0..=100).contains(&value)).then(|| (id.clone(), value as f32))
        })
        .collect()
}

// ---- NVIDIA: NVML ----

fn nvml() -> Option<&'static Nvml> {
    static N: OnceLock<Option<Nvml>> = OnceLock::new();
    N.get_or_init(|| Nvml::init().ok()).as_ref()
}

fn nv_error(e: NvmlError) -> String {
    match e {
        NvmlError::NoPermission => "Setting an NVIDIA fan needs SystemCore running as administrator".into(),
        NvmlError::NotSupported => "This NVIDIA card does not allow manual fan speed".into(),
        e => format!("NVIDIA driver: {e}"),
    }
}

fn nv_list(nvml: &Nvml) -> Vec<(u32, Fan)> {
    (0..nvml.device_count().unwrap_or(0))
        .filter_map(|i| {
            let d = nvml.device_by_index(i).ok()?;
            if d.num_fans().ok()? == 0 {
                return None;
            }
            let pci = d.pci_info().ok()?;
            let (min, max) = d.min_max_fan_speed().unwrap_or((0, 100));
            Some((
                i,
                Fan {
                    id: pci_id(pci.domain, pci.bus, pci.device, 0),
                    name: d.name().unwrap_or_else(|_| "NVIDIA GPU".into()),
                    kind: "gpu",
                    min_percent: min.max(FLOOR),
                    max_percent: max.min(100),
                    min_temp: TEMP_RANGE.0,
                    max_temp: TEMP_RANGE.1,
                    headers: vec![],
                    members: vec![],
                    curve: None,
                },
            ))
        })
        .collect()
}

fn nv_apply(nvml: &Nvml, index: u32, percent: Option<u32>) -> Result<(), String> {
    let mut d = nvml.device_by_index(index).map_err(nv_error)?;
    for fan in 0..d.num_fans().map_err(nv_error)? {
        match percent {
            Some(p) => d.set_fan_speed(fan, p),
            None => d.set_default_fan_speed(fan),
        }
        .map_err(nv_error)?;
    }
    Ok(())
}

// ---- public ----

/// Every fan group with the hardware behind it.
fn targets() -> (Vec<(Fan, Vec<Target>)>, Option<String>) {
    let mut out: Vec<(Fan, Vec<Target>)> = adl()
        .map(|api| {
            amd_cards(api)
                .into_iter()
                .map(|c| {
                    let (s, t) = (c.init[curve_speed(0)], c.init[curve_temp(0)]);
                    let fan = Fan {
                        id: c.id.clone(),
                        name: c.name.clone(),
                        kind: "gpu",
                        min_percent: (s.min as u32).max(FLOOR),
                        max_percent: s.max as u32,
                        min_temp: t.min as u32,
                        max_temp: t.max as u32,
                        headers: vec![],
                        members: vec![],
                        curve: None,
                    };
                    (fan, vec![Target::Amd(c)])
                })
                .collect()
        })
        .unwrap_or_default();
    out.extend(nvml().map(nv_list).unwrap_or_default().into_iter().map(|(i, f)| (f, vec![Target::Nvidia(i)])));
    let case_error = match super::board_fans::speeds() {
        Ok(rpms) => {
            let layout = super::board_fans::layout();
            let header_name = |i: usize| layout.header_names.get(i).map(|n| n.to_string()).unwrap_or_else(|| format!("FAN{}", i + 1));
            for (kind, name) in [("cpu", "Processor cooler"), ("case", "Case fans")] {
                // Headers the board does not wire (beyond its name list) stay out; unknown boards keep them all.
                let headers: Vec<usize> = (0..rpms.len())
                    .filter(|&i| layout.header_names.is_empty() || i < layout.header_names.len())
                    .filter(|i| layout.cpu_headers.contains(i) == (kind == "cpu"))
                    .collect();
                // Headers reading 0 RPM have nothing connected; they follow the group anyway, which is harmless.
                let members: Vec<Member> = headers.iter().filter_map(|&i| Some(Member { name: header_name(i), rpm: rpms[i].filter(|&r| r > 0)? })).collect();
                if members.is_empty() {
                    continue;
                }
                let fan = Fan {
                    id: kind.into(),
                    name: name.into(),
                    kind,
                    min_percent: FLOOR,
                    max_percent: 100,
                    min_temp: TEMP_RANGE.0,
                    max_temp: TEMP_RANGE.1,
                    headers: headers.iter().map(|&i| header_name(i)).collect(),
                    members,
                    curve: None,
                };
                out.push((fan, headers.into_iter().map(Target::Header).collect()));
            }
            None
        }
        Err(e) => Some(e),
    };
    (out, case_error)
}

/// Every fan group SystemCore can drive.
pub fn list() -> FanList {
    let active = state().lock().unwrap_or_else(|e| e.into_inner());
    let (all, case_error) = targets();
    let fans = all
        .into_iter()
        .map(|(mut f, _)| {
            if let Some(a) = active.get(&f.id) {
                f.curve = Some(a.curve);
            }
            f
        })
        .collect();
    FanList { fans, case_error }
}

/// Named motherboard temperatures ("system", "vrm", "chipset"...), for the cooling map.
pub fn board_temps() -> Vec<(&'static str, f32)> {
    let Ok(t) = super::board_fans::temperatures() else { return vec![] };
    super::board_fans::layout().temps.iter().filter_map(|&(i, key)| Some((key, (*t.get(i)?)?))).collect()
}

/// Temperatures rise from point to point, speeds never fall, everything within the fan's ranges.
fn validate(curve: &Curve, fan: &Fan) -> Result<(), String> {
    for (i, p) in curve.iter().enumerate() {
        if !(fan.min_temp..=fan.max_temp).contains(&p.temp) {
            return Err(format!("Curve temperatures must be between {} and {} °C", fan.min_temp, fan.max_temp));
        }
        if !(fan.min_percent..=fan.max_percent).contains(&p.percent) {
            return Err(format!("Curve speeds must be between {}% and {}%", fan.min_percent, fan.max_percent));
        }
        if i > 0 && (p.temp <= curve[i - 1].temp || p.percent < curve[i - 1].percent) {
            return Err("Each curve point must be hotter than the one before, and not slower".into());
        }
    }
    Ok(())
}

/// Speed on the curve at `t` °C: flat before the first and after the last point, straight lines between.
fn interpolate(curve: &Curve, t: f32) -> u32 {
    if t <= curve[0].temp as f32 {
        return curve[0].percent;
    }
    for w in curve.windows(2) {
        let (a, b) = (w[0], w[1]);
        if t <= b.temp as f32 {
            let k = (t - a.temp as f32) / (b.temp - a.temp) as f32;
            return (a.percent as f32 + k * (b.percent as f32 - a.percent as f32)).round() as u32;
        }
    }
    curve[4].percent
}

/// The temperature a group follows: a graphics card its own, the CPU cooler the processor, the case fans the
/// hotter of processor and graphics cards (both heat the case). None when there is no reading.
fn source_temp(id: &str, kind: &str, cpu: Option<f32>, gpus: &[(String, f32)]) -> Option<f32> {
    match kind {
        "gpu" => gpus.iter().find(|g| g.0 == id).map(|g| g.1),
        "cpu" => cpu,
        _ => cpu.into_iter().chain(gpus.iter().map(|g| g.1)).reduce(f32::max),
    }
}

/// Speed a software curve wants now; None: hand the fans back (no temperature reading).
fn wanted(curve: &Curve, temp: Option<f32>) -> Option<u32> {
    let t = temp?;
    Some(if t >= HOT_C { 100 } else { interpolate(curve, t) })
}

/// Software fans: Some(percent) fixed duty, None automatic. Every target is tried; the first error is returned.
fn drive(targets: &[Target], percent: Option<u32>) -> Result<(), String> {
    let mut result = Ok(());
    for target in targets {
        let r = match target {
            Target::Amd(_) => Ok(()),
            Target::Nvidia(i) => nvml().ok_or_else(|| "NVIDIA driver not available".to_string()).and_then(|n| nv_apply(n, *i, percent)),
            Target::Header(i) => match percent {
                Some(p) => super::board_fans::set_duty(*i, p),
                None => super::board_fans::restore(*i),
            },
        };
        if result.is_ok() {
            result = r;
        }
    }
    result
}

fn release(targets: &[Target]) -> Result<(), String> {
    match targets {
        [Target::Amd(card)] => amd_apply(adl().ok_or("AMD driver not available")?, card, None),
        t => drive(t, None),
    }
}

/// Runs `curve` on fan group `id`.
pub fn set_curve(id: &str, curve: Curve) -> Result<(), String> {
    let mut active = state().lock().unwrap_or_else(|e| e.into_inner());
    let (fan, targets) = targets().0.into_iter().find(|(f, _)| f.id == id).ok_or("This fan cannot be controlled")?;
    validate(&curve, &fan)?;
    let applied = match targets.as_slice() {
        [Target::Amd(card)] => {
            amd_apply(adl().ok_or("AMD driver not available")?, card, Some(&curve))?;
            None
        }
        t => {
            // Applied at once, so a refusal (rights, driver) shows on the page instead of in `tick`.
            let (cpu, gpus) = temps().lock().unwrap_or_else(|e| e.into_inner()).clone();
            let want = wanted(&curve, source_temp(id, fan.kind, cpu, &gpus));
            if let Err(e) = drive(t, want) {
                let _ = drive(t, None);
                return Err(e);
            }
            want
        }
    };
    active.insert(id.to_owned(), Active { kind: fan.kind, targets, curve, applied });
    Ok(())
}

/// Hands group `id` back to the driver's / BIOS's automatic control.
pub fn reset(id: &str) -> Result<(), String> {
    let mut active = state().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(a) = active.get(id) {
        release(&a.targets)?;
        active.remove(id);
    }
    Ok(())
}

/// On quit: every fan SystemCore drives goes back to automatic.
pub fn reset_all() {
    let mut active = state().lock().unwrap_or_else(|e| e.into_inner());
    active.retain(|id, a| match release(&a.targets) {
        Ok(()) => false,
        Err(e) => {
            eprintln!("fan reset {id}: {e}");
            true
        }
    });
}

/// From the collector every couple of seconds: runs the software curves and the heat guard.
pub fn tick(cpu: Option<f32>, gpus: Vec<(String, f32)>) {
    let mut active = state().lock().unwrap_or_else(|e| e.into_inner());
    for (id, a) in active.iter_mut() {
        let temp = source_temp(id, a.kind, cpu, &gpus);
        if let [Target::Amd(_)] = a.targets.as_slice() {
            if temp.is_some_and(|t| t >= HOT_C) && a.applied.is_none() {
                // The driver's own curve takes over; marked so it is not re-sent every tick.
                if release(&a.targets).is_ok() {
                    a.applied = Some(100);
                    eprintln!("GPU {id} hot: driver fan curve back");
                }
            }
            continue;
        }
        let want = wanted(&a.curve, temp);
        if want != a.applied {
            match drive(&a.targets, want) {
                Ok(()) => a.applied = want,
                Err(e) => eprintln!("fan {id}: {e}"),
            }
        }
    }
    *temps().lock().unwrap_or_else(|e| e.into_inner()) = (cpu, gpus);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init(t_max: i32, s_max: i32) -> Vec<Od8Init> {
        (0..COUNT as i32).map(|i| Od8Init { feature_id: CAP_FAN_CURVE, default: 0, min: if i % 2 == 1 { 25 } else { 0 }, max: if i % 2 == 1 { t_max } else { s_max } }).collect()
    }

    #[test]
    fn curve_table_check() {
        assert!(curve_ok(CAP_FAN_CURVE, &init(100, 100)));
        assert!(!curve_ok(0, &init(100, 100)), "card without a fan curve");
        assert!(!curve_ok(CAP_FAN_CURVE, &init(100, 255)), "speed in PWM units, not percent");
        assert!(!curve_ok(CAP_FAN_CURVE, &init(100, 100)[..25]), "table too short");
        let mut wrong = init(100, 100);
        wrong[curve_speed(2)].feature_id = CAP_ZERO_RPM;
        assert!(!curve_ok(CAP_FAN_CURVE, &wrong), "entry of another feature");
    }

    fn curve(points: [(u32, u32); 5]) -> Curve {
        points.map(|(temp, percent)| Point { temp, percent })
    }

    fn case_fan() -> Fan {
        Fan { id: "case".into(), name: String::new(), kind: "case", min_percent: 30, max_percent: 100, min_temp: 20, max_temp: 100, headers: vec![], members: vec![], curve: None }
    }

    #[test]
    fn curve_validation() {
        let ok = curve([(30, 30), (50, 40), (60, 55), (70, 75), (80, 100)]);
        assert!(validate(&ok, &case_fan()).is_ok());
        assert!(validate(&curve([(30, 20), (50, 40), (60, 55), (70, 75), (80, 100)]), &case_fan()).is_err(), "below the floor");
        assert!(validate(&curve([(30, 30), (30, 40), (60, 55), (70, 75), (80, 100)]), &case_fan()).is_err(), "same temperature twice");
        assert!(validate(&curve([(30, 50), (50, 40), (60, 55), (70, 75), (80, 100)]), &case_fan()).is_err(), "speed falls");
        assert!(validate(&curve([(30, 30), (50, 40), (60, 55), (70, 75), (110, 100)]), &case_fan()).is_err(), "too hot");
    }

    #[test]
    fn curve_interpolation() {
        let c = curve([(30, 30), (50, 40), (60, 60), (70, 80), (80, 100)]);
        assert_eq!(interpolate(&c, 10.0), 30);
        assert_eq!(interpolate(&c, 40.0), 35);
        assert_eq!(interpolate(&c, 65.0), 70);
        assert_eq!(interpolate(&c, 95.0), 100);
        assert_eq!(wanted(&c, Some(HOT_C)), Some(100));
        assert_eq!(wanted(&c, None), None, "no reading: back to automatic");
    }

    #[test]
    fn group_sources() {
        let gpus = vec![("0000:07:00.0".to_string(), 60.0)];
        assert_eq!(source_temp("0000:07:00.0", "gpu", Some(40.0), &gpus), Some(60.0));
        assert_eq!(source_temp("cpu", "cpu", Some(70.0), &gpus), Some(70.0), "the cooler follows the processor");
        assert_eq!(source_temp("case", "case", Some(40.0), &gpus), Some(60.0), "case: the hotter part");
        assert_eq!(source_temp("case", "case", Some(75.0), &gpus), Some(75.0));
        assert_eq!(source_temp("case", "case", None, &gpus), Some(60.0), "one reading is enough");
        assert_eq!(source_temp("case", "case", None, &[]), None);
    }

    #[test]
    fn ids_match_telemetry_format() {
        assert_eq!(pci_id(0, 3, 0, 0), "0000:03:00.0");
    }

    /// Read-only: what this PC's graphics driver reports. `cargo test real_fan_scan -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_fan_scan() {
        println!("{:#?}", list());
    }

    /// Runs a curve on this PC's GPU for a few seconds, then gives it back to the driver.
    /// `cargo test real_fan_curve -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_fan_curve() {
        let gpu = list().fans.into_iter().find(|f| f.kind == "gpu").expect("no controllable GPU");
        let rpm = || super::super::kmt::read_all().into_iter().find_map(|k| k.fan_rpm);
        println!("before: {:?} RPM", rpm());
        // Cold card (~35 °C): the first two points decide; 55% from 25 to 40 °C.
        let c = curve([(25, 55), (40, 55), (60, 70), (75, 85), (85, 100)]);
        set_curve(&gpu.id, c).expect("set curve");
        assert_eq!(list().fans.iter().find(|f| f.id == gpu.id).unwrap().curve, Some(c));
        for _ in 0..6 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            println!("curve: {:?} RPM", rpm());
        }
        reset(&gpu.id).expect("reset");
        for _ in 0..6 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            println!("automatic: {:?} RPM", rpm());
        }
    }

    /// Read-only: the AMD driver's fan percentage. `cargo test real_amd_fan_percent -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_amd_fan_percent() {
        for _ in 0..3 {
            std::thread::sleep(std::time::Duration::from_millis(1100));
            println!("{:?}", amd_fan_percent());
        }
    }
}
