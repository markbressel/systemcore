//! Motherboard fan headers on an ITE IT8688E / IT8689E Super I/O (Gigabyte AORUS B550/X570 and similar), through
//! PawnIO's LpcIO module (administrator only). Registers and the manual-mode sequence as in LibreHardwareMonitor's
//! IT87XX.cs (MPL-2.0); own implementation. Only these two chips are accepted: others use other registers.
//!
//! A header SystemCore drives is in software mode with a fixed duty; `restore` writes back the exact registers the
//! BIOS left, so its own fan curve takes over again.

use std::sync::{Mutex, OnceLock};

use super::pawnio::{with_superio, SuperIo};

const CONFIG_PORT: u16 = 0x2E;
const CHIP_ID_REG: u8 = 0x20;
const LDN_REG: u8 = 0x07;
const ENVIRONMENT_LDN: u8 = 0x04;
const BASE_ADDRESS_REG: u8 = 0x60;
const IT8688E: u16 = 0x8688;
const IT8689E: u16 = 0x8689;

const ADDRESS_OFFSET: u16 = 0x05;
const DATA_OFFSET: u16 = 0x06;
/// Bits 5–6 select the register bank (IT8689E has four); 0x10–0xAF swap with it, the fan registers need bank 0.
const BANK: u8 = 0x06;
/// Bits 4, 5, 2: 16-bit counter on for headers 4, 5, 6; off means nothing to read there.
const TACH_16BIT: u8 = 0x0C;
/// Bits 0–2: PWM output enabled for headers 1–3.
const MAIN_CTRL: u8 = 0x13;
/// Bit 7 set: the chip's automatic (BIOS) curve; clear: software duty from `PWM_DUTY`.
const PWM_CTRL: [u8; 6] = [0x15, 0x16, 0x17, 0x7f, 0xa7, 0xaf];
const PWM_DUTY: [u8; 6] = [0x63, 0x6b, 0x73, 0x7b, 0xa3, 0xab];
const TACH_LOW: [u8; 6] = [0x0d, 0x0e, 0x0f, 0x80, 0x82, 0x4c];
const TACH_HIGH: [u8; 6] = [0x18, 0x19, 0x1a, 0x81, 0x83, 0x4d];

pub const HEADERS: usize = 6;
/// Six temperature inputs at 0x29.. (signed °C; only 1–126 counts).
const TEMP_BASE: u8 = 0x29;
const TEMPS: usize = 6;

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
// shortcut: unknown boards get header 1 as the CPU fan (the usual ITE wiring) and no named temperatures; add a
// board here from LibreHardwareMonitor's tables when someone needs it.
static GENERIC: Layout = Layout { header_names: &[], cpu_headers: &[0], temps: &[] };

/// The layout for a board by its SMBIOS product name.
pub fn layout() -> &'static Layout {
    static L: OnceLock<&'static Layout> = OnceLock::new();
    L.get_or_init(|| {
        let name = sysinfo::Motherboard::new().ok().and_then(|b| b.name()).unwrap_or_default();
        layout_for(&name)
    })
}

fn layout_for(board: &str) -> &'static Layout {
    match board.trim().to_ascii_uppercase().as_str() {
        "B550 AORUS ELITE" | "B550 AORUS ELITE V2" | "B550 AORUS ELITE AX" | "B550 AORUS ELITE AX V2" | "B550 AORUS ELITE AX V3" => &B550_AORUS_ELITE,
        _ => &GENERIC,
    }
}

#[derive(Clone, Copy)]
struct Chip {
    id: u16,
    base: u16,
}

impl Chip {
    /// IT8688E drives five headers, IT8689E six.
    fn headers(&self) -> usize {
        if self.id == IT8689E { 6 } else { 5 }
    }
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

fn detect(io: &SuperIo) -> Result<Chip, String> {
    for b in [0x87, 0x01, 0x55, 0x55] {
        io.outb(CONFIG_PORT, b)?;
    }
    let found = (|| {
        let id = io.reg_inw(CHIP_ID_REG)?;
        if id != IT8688E && id != IT8689E {
            return Err(format!("Motherboard fan control is not supported on this board yet (sensor chip {id:04X})"));
        }
        io.find_bars()?;
        io.reg_outb(LDN_REG, ENVIRONMENT_LDN)?;
        let address = io.reg_inw(BASE_ADDRESS_REG)?;
        std::thread::sleep(std::time::Duration::from_millis(1));
        let verify = io.reg_inw(BASE_ADDRESS_REG)?;
        if address != verify || address < 0x100 || address & 0xF007 != 0 {
            return Err(format!("Motherboard sensor chip answered with an invalid address ({address:04X})"));
        }
        Ok(Chip { id, base: address })
    })();
    // Leave config mode.
    io.outb(CONFIG_PORT, 0x02)?;
    io.outb(CONFIG_PORT + 1, 0x02)?;
    found
}

fn read(io: &SuperIo, c: Chip, reg: u8) -> Result<u8, String> {
    io.outb(c.base + ADDRESS_OFFSET, reg)?;
    let value = io.inb(c.base + DATA_OFFSET)?;
    // The chip echoes the register number; the IT8688E does not.
    if c.id != IT8688E && io.inb(c.base + ADDRESS_OFFSET)? != reg {
        return Err(format!("Motherboard sensor chip did not answer for register {reg:02X}"));
    }
    Ok(value)
}

fn write(io: &SuperIo, c: Chip, reg: u8, value: u8) -> Result<(), String> {
    io.outb(c.base + ADDRESS_OFFSET, reg)?;
    io.outb(c.base + DATA_OFFSET, value)?;
    io.inb(c.base + ADDRESS_OFFSET).map(|_| ())
}

/// Bank 0, where the fan registers are (another tool may have left a different one selected).
fn bank0(io: &SuperIo, c: Chip) -> Result<(), String> {
    if c.id == IT8689E {
        let b = read(io, c, BANK)?;
        if b & 0x60 != 0 {
            write(io, c, BANK, b & 0x9F)?;
        }
    }
    Ok(())
}

/// 16-bit tachometer count -> RPM; None when no fan is connected.
fn rpm(count: u16) -> Option<u32> {
    match count {
        0..=0x3f => None,
        0xffff => Some(0),
        c => Some((1.35e6 / (c as f32 * 2.0)).round() as u32),
    }
}

/// What the BIOS left in a header's registers, saved before SystemCore's first write.
#[derive(Clone, Copy)]
struct Saved {
    ctrl: u8,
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
        let modes = read(io, c, TACH_16BIT)?;
        (0..c.headers())
            .map(|i| {
                let counter_on = match i {
                    3 => modes & 0x10 != 0,
                    4 => modes & 0x20 != 0,
                    5 => modes & 0x04 != 0,
                    _ => true,
                };
                if !counter_on {
                    return Ok(None);
                }
                let low = read(io, c, TACH_LOW[i])? as u16;
                let high = read(io, c, TACH_HIGH[i])? as u16;
                Ok(rpm(high << 8 | low))
            })
            .collect()
    })
}

/// The six temperature inputs in °C (None: not connected).
pub fn temperatures() -> Result<Vec<Option<f32>>, String> {
    let c = chip()?;
    with_superio(|io| {
        bank0(io, c)?;
        (0..TEMPS as u8)
            .map(|i| {
                let v = read(io, c, TEMP_BASE + i)? as i8;
                Ok((1..127).contains(&v).then_some(v as f32))
            })
            .collect()
    })
}

/// Fixed duty in percent on header `i` (software mode).
pub fn set_duty(i: usize, percent: u32) -> Result<(), String> {
    let c = chip()?;
    if i >= c.headers() {
        return Err("No such fan header".into());
    }
    let duty = (percent.min(100) * 255 / 100) as u8;
    let mut saved = saved().lock().unwrap_or_else(|e| e.into_inner());
    with_superio(|io| {
        bank0(io, c)?;
        let s = match saved[i] {
            Some(s) => s,
            None => {
                let s = Saved {
                    ctrl: read(io, c, PWM_CTRL[i])?,
                    output_enabled: i >= 3 || read(io, c, MAIN_CTRL)? & (1 << i) != 0,
                    duty: read(io, c, PWM_DUTY[i])?,
                };
                saved[i] = Some(s);
                s
            }
        };
        if !s.output_enabled {
            write(io, c, MAIN_CTRL, read(io, c, MAIN_CTRL)? | 1 << i)?;
        }
        // Software mode; the IT8689E wants exactly 0x7F here (LibreHardwareMonitor).
        write(io, c, PWM_CTRL[i], if c.id == IT8689E { 0x7F } else { s.ctrl & 0x7F })?;
        write(io, c, PWM_DUTY[i], duty)
    })
}

/// Header `i` back to exactly what the BIOS had set.
pub fn restore(i: usize) -> Result<(), String> {
    let mut saved = saved().lock().unwrap_or_else(|e| e.into_inner());
    let Some(s) = saved[i] else { return Ok(()) };
    let c = chip()?;
    with_superio(|io| {
        bank0(io, c)?;
        write(io, c, PWM_CTRL[i], s.ctrl)?;
        if i < 3 {
            let main = read(io, c, MAIN_CTRL)?;
            if (main & (1 << i) != 0) != s.output_enabled {
                write(io, c, MAIN_CTRL, main ^ (1 << i))?;
            }
        }
        write(io, c, PWM_DUTY[i], s.duty)
    })?;
    saved[i] = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tach_to_rpm() {
        assert_eq!(rpm(0), None);
        assert_eq!(rpm(0x3f), None);
        assert_eq!(rpm(0xffff), Some(0));
        assert_eq!(rpm(675), Some(1000)); // 1.35e6 / 1350
    }

    /// Read-only: chip detection and fan speeds. Needs an elevated shell.
    /// `cargo test real_ite_scan -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_ite_scan() {
        println!("chip {:?}", chip().map(|c| (c.id, c.base, c.headers())));
        println!("rpm {:?}", speeds());
        println!("temps {:?}", temperatures());
        println!("board layout: {:?}", layout().header_names);
        println!("groups {:#?}", super::super::fans::list());
        println!("board temps {:?}", super::super::fans::board_temps());
    }

    #[test]
    fn board_layouts() {
        assert_eq!(layout_for("B550 AORUS ELITE V2").cpu_headers, &[0, 4]);
        assert_eq!(layout_for(" b550 aorus elite ").header_names[4], "CPU_OPT");
        assert!(layout_for("X570 AORUS MASTER").temps.is_empty());
    }

    /// Header 4 at full speed for a few seconds, then the BIOS registers back. Needs an elevated shell.
    /// `cargo test real_ite_set -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_ite_set() {
        println!("before {:?}", speeds());
        set_duty(3, 100).expect("set");
        for _ in 0..5 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            println!("100%   {:?}", speeds());
        }
        restore(3).expect("restore");
        for _ in 0..5 {
            std::thread::sleep(std::time::Duration::from_secs(1));
            println!("bios   {:?}", speeds());
        }
    }
}
