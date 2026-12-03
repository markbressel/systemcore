//! Motherboard fan headers on the board's Super I/O chip, through PawnIO's LpcIO module (administrator only):
//! - ITE IT86xx/IT87xx with 8-bit PWM registers (Gigabyte),
//! - Nuvoton NCT6779D–NCT6799D (ASUS, ASRock, older MSI),
//! - Nuvoton NCT6683D/NCT6686D/NCT6687D (MSI, some ASRock).
//!
//! Detection, registers and sequences as in LibreHardwareMonitor's LpcIO.cs, IT87XX.cs and Nct677X.cs (MPL-2.0);
//! own implementation. A header SystemCore drives is in software (manual) mode with a fixed duty; `restore` writes
//! back the exact registers the BIOS left, so its own fan curve takes over again.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::pawnio::{with_superio, SuperIo};

const CHIP_ID_REG: u8 = 0x20;
const LDN_REG: u8 = 0x07;
const BASE_ADDRESS_REG: u8 = 0x60;
const ADDRESS_OFFSET: u16 = 0x05;
const DATA_OFFSET: u16 = 0x06;

pub const HEADERS: usize = 8;

/// What each header and temperature input is on a board (LibreHardwareMonitor's SuperIOHardware.cs tables).
pub struct Layout {
    pub header_names: &'static [&'static str],
    /// Headers of the processor cooler; the rest are case fans.
    pub cpu_headers: &'static [usize],
    /// (input, key): "system", "system2", "cpu", "pcie", "vrm", "chipset".
    pub temps: &'static [(usize, &'static str)],
}

static B550_AORUS_ELITE: Layout = Layout {
    header_names: &["CPU_FAN", "SYS_FAN1", "SYS_FAN2", "SYS_FAN3", "CPU_OPT"],
    cpu_headers: &[0, 4],
    temps: &[(0, "system"), (1, "system2"), (2, "cpu"), (3, "pcie"), (4, "vrm"), (5, "chipset")],
};
// shortcut: unknown boards get the chip's usual wiring and no named temperatures; add a board here from
// LibreHardwareMonitor's tables when someone needs it.
/// ITE: header 1 is the CPU fan.
static ITE_GENERIC: Layout = Layout { header_names: &[], cpu_headers: &[0], temps: &[] };
/// NCT67xx: SYSFANIN, CPUFANIN, AUXFANIN0… — header 2 is the CPU fan.
static NCT67_GENERIC: Layout = Layout { header_names: &[], cpu_headers: &[1], temps: &[] };
/// NCT668x as MSI wires it (the manual-mode bits in LibreHardwareMonitor): CPU fan, pump, then system fans.
static NCT668_GENERIC: Layout = Layout {
    header_names: &["CPU_FAN", "PUMP_FAN", "SYS_FAN1", "SYS_FAN2", "SYS_FAN3", "SYS_FAN4", "SYS_FAN5", "SYS_FAN6"],
    cpu_headers: &[0, 1],
    temps: &[],
};

fn board_name() -> String {
    sysinfo::Motherboard::new().ok().and_then(|b| b.name()).unwrap_or_default()
}

/// The layout for this board: by SMBIOS product name, else the chip family's usual wiring.
pub fn layout() -> &'static Layout {
    static L: OnceLock<&'static Layout> = OnceLock::new();
    L.get_or_init(|| layout_for(&board_name(), chip().map(|c| c.family).unwrap_or(Family::Ite)))
}

fn layout_for(board: &str, family: Family) -> &'static Layout {
    match board.trim().to_ascii_uppercase().as_str() {
        "B550 AORUS ELITE" | "B550 AORUS ELITE V2" | "B550 AORUS ELITE AX" | "B550 AORUS ELITE AX V2" | "B550 AORUS ELITE AX V3" => &B550_AORUS_ELITE,
        _ => match family {
            Family::Ite => &ITE_GENERIC,
            Family::Nct67 => &NCT67_GENERIC,
            Family::Nct668 => &NCT668_GENERIC,
        },
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Family {
    /// ITE with 8-bit ("extended") PWM registers; plain 8-bit register numbers.
    Ite,
    /// Banked 12-bit register numbers (bank in the high byte); manual mode is 0 in the mode register.
    Nct67,
    /// Registers behind an EC page window; manual mode is one bit per header in 0xA00.
    Nct668,
}

#[derive(Clone, Copy, Debug)]
struct Chip {
    /// ITE: chip id; Nuvoton: chip id byte << 8 | revision.
    id: u16,
    family: Family,
    base: u16,
    headers: usize,
}

// ---- detection ----

/// Controllable headers of ITE chips with 8-bit PWM registers (LibreHardwareMonitor's control counts).
/// The IT8792E (secondary chip on 0x4E) is left out.
fn ite_headers(id: u16) -> Option<usize> {
    Some(match id {
        0x8613 => 4,
        0x8625 | 0x8628 | 0x8665 | 0x8689 | 0x8696 => 6,
        0x8620 | 0x8686 | 0x8688 => 5,
        0x8631 | 0x8638 => 2,
        0x8655 | 0x8695 /* IT87952E */ | 0x8721 | 0x8728 | 0x8772 => 3,
        _ => return None,
    })
}

/// Nuvoton chips SystemCore can drive, by id byte << 8 | revision.
fn nuvoton(id: u16) -> Option<(Family, usize)> {
    Some(match id {
        0xC560..=0xC56F => (Family::Nct67, 5), // NCT6779D
        0xC803 | 0xC911 | 0xC913 | 0xD121 | 0xD352 | 0xD423 => (Family::Nct67, 6), // NCT6791D–NCT6796D
        0xD42A | 0xD451 | 0xD42B | 0xD802 => (Family::Nct67, 7), // NCT6796DR, NCT6797D, NCT6798D, NCT6799D
        0xC732 | 0xD440 | 0xD441 | 0xD592 => (Family::Nct668, 8), // NCT6683D, NCT6686D, NCT6687D
        _ => return None,
    })
}

enum Probe {
    Found(Chip),
    Unknown(u16),
    Absent,
}

/// The hardware-monitor base address of the selected logical device, read twice.
fn base_address(io: &SuperIo) -> Result<u16, String> {
    let address = io.reg_inw(BASE_ADDRESS_REG)?;
    std::thread::sleep(Duration::from_millis(1));
    let verify = io.reg_inw(BASE_ADDRESS_REG)?;
    // The low three bits are not part of the address; some firmware leaves them set (PawnIO masks them too).
    let base = address & 0xFFF8;
    if address != verify || base < 0x100 || base & 0xF000 != 0 {
        return Err(format!("Motherboard sensor chip answered with an invalid address ({address:04X})"));
    }
    Ok(base)
}

/// MSI's 800-series boards have an NCT6687D with another fan engine (NCT6687DR) that needs a handshake.
fn msi_800_series() -> bool {
    let name = board_name().to_ascii_uppercase();
    ["B840", "B850", "B860", "X870", "Z890"].iter().any(|s| name.contains(s))
}

fn probe_nuvoton(io: &SuperIo, port: u16) -> Result<Probe, String> {
    io.outb(port, 0x87)?;
    io.outb(port, 0x87)?;
    let id = io.reg_inw(CHIP_ID_REG)?;
    let Some((family, headers)) = nuvoton(id) else {
        if matches!(id >> 8, 0 | 0xFF) {
            return Ok(Probe::Absent);
        }
        io.outb(port, 0xAA)?;
        return Ok(Probe::Unknown(id));
    };
    let base = (|| {
        io.find_bars()?;
        io.reg_outb(LDN_REG, 0x0B)?;
        let base = base_address(io)?;
        // NCT6791D and newer can lock the monitor's I/O space (bit 4 of 0x28); reads then return garbage.
        if family == Family::Nct67 && !(0xC560..=0xC56F).contains(&id) {
            let lock = io.reg_inb(0x28)?;
            if lock & 0x10 != 0 {
                io.reg_outb(0x28, lock & !0x10)?;
            }
        }
        Ok::<_, String>(base)
    })();
    io.outb(port, 0xAA)?;
    let c = Chip { id, family, base: base?, headers };
    if id == 0xD592 && msi_800_series() {
        return Err("Motherboard fan control is not supported on MSI 800-series boards yet".into());
    }
    if family == Family::Nct67 && (read(io, c, 0x804F)? as u16) << 8 | read(io, c, 0x004F)? as u16 != 0x5CA3 {
        return Err("Motherboard sensor chip did not identify itself as Nuvoton".into());
    }
    Ok(Probe::Found(c))
}

/// ITE chips on 0x2E.
fn probe_ite(io: &SuperIo) -> Result<Probe, String> {
    for b in [0x87, 0x01, 0x55, 0x55] {
        io.outb(0x2E, b)?;
    }
    let id = io.reg_inw(CHIP_ID_REG)?;
    if matches!(id, 0 | 0xFFFF) {
        return Ok(Probe::Absent);
    }
    let found = (|| {
        let Some(headers) = ite_headers(id) else { return Ok(None) };
        io.find_bars()?;
        io.reg_outb(LDN_REG, 0x04)?;
        Ok::<_, String>(Some(Chip { id, family: Family::Ite, base: base_address(io)?, headers }))
    })();
    // Leave config mode.
    io.outb(0x2E, 0x02)?;
    io.outb(0x2F, 0x02)?;
    let Some(c) = found? else { return Ok(Probe::Unknown(id)) };
    bank0(io, c)?;
    let vendor = read(io, c, 0x58)?;
    // Bit 4 of the configuration register is always set (not on the IT8655E/IT8665E).
    let config = read(io, c, 0x00)?;
    if !matches!(vendor, 0x90 | 0x7F) || (config & 0x10 == 0 && !matches!(id, 0x8655 | 0x8665)) {
        return Err("Motherboard sensor chip did not identify itself as ITE".into());
    }
    Ok(Probe::Found(c))
}

/// Both config ports, Nuvoton first (as LibreHardwareMonitor). Leaves the module on the found chip's port.
fn detect(io: &SuperIo) -> Result<Chip, String> {
    let mut unknown = None;
    for slot in [0u8, 1] {
        io.select_slot(slot)?;
        let mut probe = probe_nuvoton(io, if slot == 0 { 0x2E } else { 0x4E })?;
        if slot == 0 && matches!(probe, Probe::Absent) {
            probe = probe_ite(io)?;
        }
        match probe {
            Probe::Found(c) => return Ok(c),
            Probe::Unknown(id) => unknown = unknown.or(Some(id)),
            Probe::Absent => {}
        }
    }
    Err(match unknown {
        Some(id) => format!("Motherboard fan control is not supported on this board yet (sensor chip {id:04X})"),
        None => "No motherboard fan controller found: laptops and many prebuilt PCs do not let programs drive their fans".into(),
    })
}

/// The chip, found once (a busy bus lock is retried next time).
fn chip() -> Result<Chip, String> {
    static CHIP: Mutex<Option<Result<Chip, String>>> = Mutex::new(None);
    let mut cached = CHIP.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(r) = cached.as_ref() {
        return r.clone();
    }
    let r = with_superio(detect);
    if !matches!(&r, Err(e) if e.contains("busy")) {
        *cached = Some(r.clone());
    }
    r
}

// ---- register access ----

/// Nuvoton NCT668x: claims the EC page window (0xFF = free; taken anyway after 500 ms, as LibreHardwareMonitor)
/// and points it at `reg`.
fn ec_select(io: &SuperIo, c: Chip, reg: u16) -> Result<(), String> {
    let page = c.base + 0x04;
    let start = Instant::now();
    let mut access = io.inb(page)?;
    while access != 0xFF && start.elapsed() < Duration::from_millis(500) {
        std::thread::sleep(Duration::from_millis(1));
        access = io.inb(page)?;
    }
    if access != 0xFF {
        io.outb(page, 0xFF)?;
    }
    io.outb(page, (reg >> 8) as u8)?;
    io.outb(c.base + ADDRESS_OFFSET, reg as u8)
}

fn read(io: &SuperIo, c: Chip, reg: u16) -> Result<u8, String> {
    let (addr, data) = (c.base + ADDRESS_OFFSET, c.base + DATA_OFFSET);
    match c.family {
        Family::Ite => {
            io.outb(addr, reg as u8)?;
            let value = io.inb(data)?;
            // The chip echoes the register number; the IT8688E does not.
            if c.id != 0x8688 && io.inb(addr)? != reg as u8 {
                return Err(format!("Motherboard sensor chip did not answer for register {reg:02X}"));
            }
            Ok(value)
        }
        Family::Nct67 => {
            io.outb(addr, 0x4E)?; // bank select
            io.outb(data, (reg >> 8) as u8)?;
            io.outb(addr, reg as u8)?;
            io.inb(data)
        }
        Family::Nct668 => {
            ec_select(io, c, reg)?;
            let value = io.inb(data)?;
            io.outb(c.base + 0x04, 0xFF)?; // free the window
            Ok(value)
        }
    }
}

fn write(io: &SuperIo, c: Chip, reg: u16, value: u8) -> Result<(), String> {
    let (addr, data) = (c.base + ADDRESS_OFFSET, c.base + DATA_OFFSET);
    match c.family {
        Family::Ite => {
            io.outb(addr, reg as u8)?;
            io.outb(data, value)?;
            io.inb(addr).map(|_| ())
        }
        Family::Nct67 => {
            io.outb(addr, 0x4E)?;
            io.outb(data, (reg >> 8) as u8)?;
            io.outb(addr, reg as u8)?;
            io.outb(data, value)
        }
        Family::Nct668 => {
            ec_select(io, c, reg)?;
            io.outb(data, value)?;
            io.outb(c.base + 0x04, 0xFF)
        }
    }
}

/// ITE bank 0, where the fan registers are (another tool may have left a different one selected): bits 5–6 of
/// 0x06 select the bank on the chips that have banks; 0x10–0xAF swap with it.
fn bank0(io: &SuperIo, c: Chip) -> Result<(), String> {
    if c.family == Family::Ite && matches!(c.id, 0x8689 | 0x8665 | 0x8655) {
        let b = read(io, c, 0x06)?;
        if b & 0x60 != 0 {
            write(io, c, 0x06, b & 0x9F)?;
        }
    }
    Ok(())
}

// ---- ITE registers ----

/// Bit 7 set: the chip's automatic (BIOS) curve; clear: software duty from `ITE_PWM_DUTY`.
fn ite_pwm_ctrl(c: Chip, i: usize) -> u16 {
    let regs: [u16; 6] = if matches!(c.id, 0x8665 | 0x8625) { [0x15, 0x16, 0x17, 0x1e, 0x1f, 0x92] } else { [0x15, 0x16, 0x17, 0x7f, 0xa7, 0xaf] };
    regs[i]
}
const ITE_PWM_DUTY: [u16; 6] = [0x63, 0x6b, 0x73, 0x7b, 0xa3, 0xab];
/// Bits 0–2: PWM output enabled for headers 1–3.
const ITE_MAIN_CTRL: u16 = 0x13;

// ---- Nuvoton registers ----

const NCT67_MODE: [u16; 7] = [0x102, 0x202, 0x302, 0x802, 0x902, 0xA02, 0xB02];
const NCT67_DUTY: [u16; 7] = [0x109, 0x209, 0x309, 0x809, 0x909, 0xA09, 0xB09];
/// 13-bit tachometer counts (high byte, then low 5 bits).
const NCT67_COUNT: [u16; 7] = [0x4B0, 0x4B2, 0x4B4, 0x4B6, 0x4B8, 0x4BA, 0x4CC];
const NCT668_MODE: u16 = 0xA00;
const NCT668_REQUEST: u16 = 0xA01;
const NCT668_DUTY: u16 = 0xA28;
/// Direct RPM, 16-bit big-endian.
const NCT668_RPM: u16 = 0x140;

/// Runs `f` inside the NCT668x's fan configuration request (request, 50 ms, change, complete, 50 ms).
fn nct668_config(io: &SuperIo, c: Chip, f: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    write(io, c, NCT668_REQUEST, 0x80)?;
    std::thread::sleep(Duration::from_millis(50));
    let r = f();
    write(io, c, NCT668_REQUEST, 0x40)?;
    std::thread::sleep(Duration::from_millis(50));
    r
}

/// ITE 16-bit tachometer count -> RPM; None when no fan is connected.
fn ite_rpm(count: u16) -> Option<u32> {
    match count {
        0..=0x3f => None,
        0xffff => Some(0),
        c => Some((1.35e6 / (c as f32 * 2.0)).round() as u32),
    }
}

/// Nuvoton 13-bit tachometer count -> RPM; 0 when stopped, None when nothing is read.
fn nct_rpm(high: u8, low: u8) -> Option<u32> {
    match (high as u32) << 5 | (low as u32 & 0x1F) {
        0x1FFF.. => Some(0),
        0..=0x14 => None,
        c => Some((1.35e6 / c as f32).round() as u32),
    }
}

// ---- public ----

/// What the BIOS left in a header's registers, saved before SystemCore's first write.
#[derive(Clone, Copy)]
struct Saved {
    /// ITE: PWM control register; NCT67: mode register; NCT668: the header's manual-mode bit.
    ctrl: u8,
    /// ITE headers 1–3 only.
    output_enabled: bool,
    duty: u8,
}

fn saved() -> &'static Mutex<[Option<Saved>; HEADERS]> {
    static S: OnceLock<Mutex<[Option<Saved>; HEADERS]>> = OnceLock::new();
    S.get_or_init(Default::default)
}

/// Fan speed of each header the chip has.
pub fn speeds() -> Result<Vec<Option<u32>>, String> {
    let c = chip()?;
    with_superio(|io| {
        bank0(io, c)?;
        let modes = if c.family == Family::Ite { read(io, c, 0x0C)? } else { 0 };
        (0..c.headers)
            .map(|i| match c.family {
                Family::Ite => {
                    // 16-bit counter on? Off means nothing to read there.
                    let counter_on = match i {
                        3 => modes & 0x10 != 0,
                        4 => modes & 0x20 != 0,
                        5 if c.id == 0x8665 => read(io, c, 0x0B)? & 0x08 != 0,
                        5 => modes & 0x04 != 0,
                        _ => true,
                    };
                    if !counter_on {
                        return Ok(None);
                    }
                    let alt = i == 5 && matches!(c.id, 0x8665 | 0x8625);
                    let low = read(io, c, if alt { 0x93 } else { [0x0d, 0x0e, 0x0f, 0x80, 0x82, 0x4c][i] })? as u16;
                    let high = read(io, c, if alt { 0x94 } else { [0x18, 0x19, 0x1a, 0x81, 0x83, 0x4d][i] })? as u16;
                    Ok(ite_rpm(high << 8 | low))
                }
                Family::Nct67 => Ok(nct_rpm(read(io, c, NCT67_COUNT[i])?, read(io, c, NCT67_COUNT[i] + 1)?)),
                Family::Nct668 => {
                    let reg = NCT668_RPM + 2 * i as u16;
                    Ok(Some((read(io, c, reg)? as u32) << 8 | read(io, c, reg + 1)? as u32))
                }
            })
            .collect()
    })
}

/// The six ITE temperature inputs at 0x29.. in °C (None: not connected); none on Nuvoton chips (not used yet).
pub fn temperatures() -> Result<Vec<Option<f32>>, String> {
    let c = chip()?;
    if c.family != Family::Ite {
        return Ok(vec![]);
    }
    with_superio(|io| {
        bank0(io, c)?;
        (0..6u16)
            .map(|i| {
                let v = read(io, c, 0x29 + i)? as i8;
                Ok((1..127).contains(&v).then_some(v as f32))
            })
            .collect()
    })
}

/// Fixed duty in percent on header `i` (software mode).
pub fn set_duty(i: usize, percent: u32) -> Result<(), String> {
    let c = chip()?;
    if i >= c.headers {
        return Err("No such fan header".into());
    }
    let duty = (percent.min(100) * 255 / 100) as u8;
    let mut saved = saved().lock().unwrap_or_else(|e| e.into_inner());
    with_superio(|io| {
        bank0(io, c)?;
        let s = match saved[i] {
            Some(s) => s,
            None => {
                let s = match c.family {
                    Family::Ite => Saved {
                        ctrl: read(io, c, ite_pwm_ctrl(c, i))?,
                        output_enabled: i >= 3 || read(io, c, ITE_MAIN_CTRL)? & (1 << i) != 0,
                        duty: read(io, c, ITE_PWM_DUTY[i])?,
                    },
                    Family::Nct67 => Saved { ctrl: read(io, c, NCT67_MODE[i])?, output_enabled: true, duty: read(io, c, NCT67_DUTY[i])? },
                    Family::Nct668 => Saved {
                        ctrl: read(io, c, NCT668_MODE)? & (1 << i),
                        output_enabled: true,
                        duty: read(io, c, NCT668_DUTY + i as u16)?,
                    },
                };
                saved[i] = Some(s);
                s
            }
        };
        match c.family {
            Family::Ite => {
                if !s.output_enabled {
                    write(io, c, ITE_MAIN_CTRL, read(io, c, ITE_MAIN_CTRL)? | 1 << i)?;
                }
                // Software mode; the IT8689E wants exactly 0x7F here (LibreHardwareMonitor).
                write(io, c, ite_pwm_ctrl(c, i), if c.id == 0x8689 { 0x7F } else { s.ctrl & 0x7F })?;
                write(io, c, ITE_PWM_DUTY[i], duty)
            }
            Family::Nct67 => {
                write(io, c, NCT67_MODE[i], 0)?; // manual
                write(io, c, NCT67_DUTY[i], duty)
            }
            Family::Nct668 => nct668_config(io, c, || {
                write(io, c, NCT668_MODE, read(io, c, NCT668_MODE)? | 1 << i)?;
                write(io, c, NCT668_DUTY + i as u16, duty)
            }),
        }
    })
}

/// Header `i` back to exactly what the BIOS had set.
pub fn restore(i: usize) -> Result<(), String> {
    let mut saved = saved().lock().unwrap_or_else(|e| e.into_inner());
    let Some(s) = saved[i] else { return Ok(()) };
    let c = chip()?;
    with_superio(|io| {
        bank0(io, c)?;
        match c.family {
            Family::Ite => {
                write(io, c, ite_pwm_ctrl(c, i), s.ctrl)?;
                if i < 3 {
                    let main = read(io, c, ITE_MAIN_CTRL)?;
                    if (main & (1 << i) != 0) != s.output_enabled {
                        write(io, c, ITE_MAIN_CTRL, main ^ (1 << i))?;
                    }
                }
                write(io, c, ITE_PWM_DUTY[i], s.duty)
            }
            Family::Nct67 => {
                write(io, c, NCT67_MODE[i], s.ctrl)?;
                write(io, c, NCT67_DUTY[i], s.duty)
            }
            Family::Nct668 => {
                write(io, c, NCT668_MODE, read(io, c, NCT668_MODE)? & !(1 << i) | s.ctrl)?;
                nct668_config(io, c, || write(io, c, NCT668_DUTY + i as u16, s.duty))
            }
        }
    })?;
    saved[i] = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tach_to_rpm() {
        assert_eq!(ite_rpm(0), None);
        assert_eq!(ite_rpm(0x3f), None);
        assert_eq!(ite_rpm(0xffff), Some(0));
        assert_eq!(ite_rpm(675), Some(1000)); // 1.35e6 / 1350
        assert_eq!(nct_rpm(0xFF, 0x1F), Some(0)); // 0x1FFF: stopped
        assert_eq!(nct_rpm(0, 0x14), None);
        assert_eq!(nct_rpm(42, 0x06), Some(1000)); // 42 << 5 | 6 = 1350
    }

    #[test]
    fn known_chips() {
        assert_eq!(ite_headers(0x8688), Some(5));
        assert_eq!(ite_headers(0x8689), Some(6));
        assert_eq!(ite_headers(0x8733), None, "IT8792E secondary chip");
        assert_eq!(nuvoton(0xD42B), Some((Family::Nct67, 7)), "NCT6798D");
        assert_eq!(nuvoton(0xD592), Some((Family::Nct668, 8)), "NCT6687D");
        assert_eq!(nuvoton(0xC562), Some((Family::Nct67, 5)), "NCT6779D");
        assert_eq!(nuvoton(0xFFFF), None);
    }

    /// Read-only: chip detection and fan speeds. Needs an elevated shell.
    /// `cargo test real_board_scan -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_board_scan() {
        println!("chip {:?}", chip());
        println!("rpm {:?}", speeds());
        println!("temps {:?}", temperatures());
        println!("board layout: {:?} cpu {:?}", layout().header_names, layout().cpu_headers);
        println!("groups {:#?}", super::super::fans::list());
        println!("board temps {:?}", super::super::fans::board_temps());
    }

    #[test]
    fn board_layouts() {
        assert_eq!(layout_for("B550 AORUS ELITE V2", Family::Ite).cpu_headers, &[0, 4]);
        assert_eq!(layout_for(" b550 aorus elite ", Family::Ite).header_names[4], "CPU_OPT");
        assert!(layout_for("X570 AORUS MASTER", Family::Ite).temps.is_empty());
        assert_eq!(layout_for("ROG STRIX B550-F GAMING", Family::Nct67).cpu_headers, &[1]);
        assert_eq!(layout_for("MAG B550 TOMAHAWK", Family::Nct668).header_names[0], "CPU_FAN");
    }

    /// Header FAN_HEADER (default 4th) at full speed for a few seconds, then the BIOS registers back.
    /// Needs an elevated shell. `cargo test real_board_set -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_board_set() {
        let i = std::env::var("FAN_HEADER").ok().and_then(|v| v.parse().ok()).unwrap_or(3);
        println!("before {:?}", speeds());
        set_duty(i, 100).expect("set");
        for _ in 0..5 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            println!("100%   {:?}", speeds());
        }
        restore(i).expect("restore");
        for _ in 0..5 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            println!("bios   {:?}", speeds());
        }
    }
}
