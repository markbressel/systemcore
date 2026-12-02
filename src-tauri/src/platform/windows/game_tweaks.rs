//! Per-game performance settings. Three are Windows' own (applied by Windows at every start, even without
//! SystemCore): graphics card preference, CPU priority and fullscreen optimizations. The High performance
//! power plan is switched by SystemCore while the game is in front.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE};
use winreg::RegKey;

/// Settings > System > Display > Graphics: "GpuPreference=2;" per full exe path.
const GPU_PREFS: &str = r"Software\Microsoft\DirectX\UserGpuPreferences";
/// Image File Execution Options: CPU priority Windows gives the process at every start (needs administrator).
const IFEO: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options";
const LAYERS: &str = r"Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers";
const FSO_FLAG: &str = "DISABLEDXMAXIMIZEDWINDOWEDMODE";
/// Exe names (lower case) that get the High performance power plan while in front.
const POWER_KEY: &str = r"Software\SystemCore";
const POWER_VALUE: &str = "PerformanceGames";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tweaks {
    /// 0 = let Windows decide, 1 = power saving GPU, 2 = high performance GPU.
    pub gpu: u8,
    /// "normal", "above_normal" or "high".
    pub priority: String,
    pub fso_disabled: bool,
    pub power_plan: bool,
}

fn file_name(exe: &str) -> Result<String, String> {
    let p = Path::new(exe);
    if !p.is_absolute() || !p.extension().is_some_and(|x| x.eq_ignore_ascii_case("exe")) || !p.is_file() {
        return Err("The game's program file was not found; refresh the list".into());
    }
    Ok(p.file_name().unwrap_or_default().to_string_lossy().to_lowercase())
}

pub fn get(exe: &str) -> Result<Tweaks, String> {
    let name = file_name(exe)?;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let gpu = hkcu
        .open_subkey(GPU_PREFS)
        .and_then(|k| k.get_value::<String, _>(exe))
        .ok()
        .and_then(|v| v.split(';').find_map(|p| p.trim().strip_prefix("GpuPreference=")?.parse().ok()))
        .unwrap_or(0);
    let priority = match RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!(r"{IFEO}\{name}\PerfOptions")).and_then(|k| k.get_value::<u32, _>("CpuPriorityClass")) {
        Ok(3) => "high",
        Ok(6) => "above_normal",
        _ => "normal",
    };
    let fso_disabled = hkcu.open_subkey(LAYERS).and_then(|k| k.get_value::<String, _>(exe)).is_ok_and(|v| v.split_whitespace().any(|t| t.eq_ignore_ascii_case(FSO_FLAG)));
    Ok(Tweaks { gpu, priority: priority.into(), fso_disabled, power_plan: power_games().contains(&name) })
}

pub fn set(exe: &str, t: &Tweaks) -> Result<(), String> {
    let name = file_name(exe)?;
    let before = get(exe)?;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    if t.gpu != before.gpu {
        let (k, _) = hkcu.create_subkey(GPU_PREFS).map_err(|e| e.to_string())?;
        match t.gpu {
            0 => k.delete_value(exe).or_else(ignore_missing),
            1 | 2 => k.set_value(exe, &format!("GpuPreference={};", t.gpu)),
            _ => return Err("Unknown graphics setting".into()),
        }
        .map_err(|e| e.to_string())?;
    }

    if t.priority != before.priority {
        let class: Option<u32> = match t.priority.as_str() {
            "normal" => None,
            "above_normal" => Some(6),
            "high" => Some(3),
            _ => return Err("Unknown priority".into()),
        };
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let path = format!(r"{IFEO}\{name}\PerfOptions");
        let r = match class {
            Some(c) => hklm.create_subkey(&path).and_then(|(k, _)| k.set_value("CpuPriorityClass", &c)),
            // Only our value goes; other IFEO settings for this exe (debuggers, mitigations) stay.
            None => match hklm.open_subkey_with_flags(&path, KEY_READ | KEY_SET_VALUE) {
                Ok(k) => k.delete_value("CpuPriorityClass").or_else(ignore_missing).map(|()| {
                    // Leave no empty keys behind; delete_subkey only removes keys without subkeys.
                    if k.enum_values().next().is_none() {
                        let _ = hklm.delete_subkey(&path);
                        let exe_key = format!(r"{IFEO}\{name}");
                        if hklm.open_subkey(&exe_key).is_ok_and(|e| e.enum_values().next().is_none() && e.enum_keys().next().is_none()) {
                            let _ = hklm.delete_subkey(&exe_key);
                        }
                    }
                }),
                Err(_) => Ok(()),
            },
        };
        r.map_err(|e| if e.kind() == std::io::ErrorKind::PermissionDenied { "Run SystemCore as administrator to change the priority.".to_string() } else { e.to_string() })?;
    }

    if t.fso_disabled != before.fso_disabled {
        let (k, _) = hkcu.create_subkey(LAYERS).map_err(|e| e.to_string())?;
        let current = k.get_value::<String, _>(exe).unwrap_or_default();
        match with_fso_flag(&current, t.fso_disabled) {
            Some(v) => k.set_value(exe, &v),
            None => k.delete_value(exe).or_else(ignore_missing),
        }
        .map_err(|e| e.to_string())?;
    }

    if t.power_plan != before.power_plan {
        let mut list = power_games();
        list.retain(|n| *n != name);
        if t.power_plan {
            list.push(name);
        }
        let (k, _) = hkcu.create_subkey(POWER_KEY).map_err(|e| e.to_string())?;
        k.set_value(POWER_VALUE, &list).map_err(|e| e.to_string())?;
        *power_cache().lock().unwrap_or_else(|e| e.into_inner()) = Some(list);
    }
    Ok(())
}

fn ignore_missing(e: std::io::Error) -> std::io::Result<()> {
    if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) }
}

/// The Layers value with the FSO flag added or removed (other compatibility flags kept); None = delete the value.
fn with_fso_flag(value: &str, on: bool) -> Option<String> {
    let mut flags: Vec<&str> = value.split_whitespace().filter(|t| *t != "~" && !t.eq_ignore_ascii_case(FSO_FLAG)).collect();
    if on {
        flags.push(FSO_FLAG);
    }
    (!flags.is_empty()).then(|| format!("~ {}", flags.join(" ")))
}

fn power_cache() -> &'static Mutex<Option<Vec<String>>> {
    static C: Mutex<Option<Vec<String>>> = Mutex::new(None);
    &C
}

/// Exe names (lower case) set to "High performance power plan while playing". Read once, then cached.
pub fn power_games() -> Vec<String> {
    power_cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get_or_insert_with(|| {
            RegKey::predef(HKEY_CURRENT_USER).open_subkey(POWER_KEY).and_then(|k| k.get_value::<Vec<String>, _>(POWER_VALUE)).unwrap_or_default()
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes the real registry for a temporary exe and removes it all again. Elevated shell only:
    /// `cargo test tweaks_roundtrip -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn tweaks_roundtrip() {
        let exe_path = std::env::temp_dir().join("sc-tweak-test.exe");
        std::fs::write(&exe_path, b"MZ").unwrap();
        let exe = exe_path.to_string_lossy().into_owned();
        let max = Tweaks { gpu: 2, priority: "high".into(), fso_disabled: true, power_plan: true };
        set(&exe, &max).unwrap();
        assert_eq!(get(&exe).unwrap(), max);
        let gpu: String = RegKey::predef(HKEY_CURRENT_USER).open_subkey(GPU_PREFS).unwrap().get_value(&exe).unwrap();
        assert_eq!(gpu, "GpuPreference=2;");
        let standard = Tweaks { gpu: 0, priority: "normal".into(), fso_disabled: false, power_plan: false };
        set(&exe, &standard).unwrap();
        assert_eq!(get(&exe).unwrap(), standard);
        assert!(RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!(r"{IFEO}\sc-tweak-test.exe")).is_err(), "IFEO key removed");
        assert!(RegKey::predef(HKEY_CURRENT_USER).open_subkey(GPU_PREFS).unwrap().get_value::<String, _>(&exe).is_err(), "GPU value removed");
        assert!(RegKey::predef(HKEY_CURRENT_USER).open_subkey(LAYERS).map(|k| k.get_value::<String, _>(&exe).is_err()).unwrap_or(true), "FSO value removed");
        let _ = std::fs::remove_file(&exe_path);
        println!("tweaks roundtrip: ok");
    }

    #[test]
    fn fso_flag_keeps_other_flags() {
        assert_eq!(with_fso_flag("", true).as_deref(), Some("~ DISABLEDXMAXIMIZEDWINDOWEDMODE"));
        assert_eq!(with_fso_flag("~ RUNASADMIN", true).as_deref(), Some("~ RUNASADMIN DISABLEDXMAXIMIZEDWINDOWEDMODE"));
        assert_eq!(with_fso_flag("~ RUNASADMIN DISABLEDXMAXIMIZEDWINDOWEDMODE", false).as_deref(), Some("~ RUNASADMIN"));
        assert_eq!(with_fso_flag("~ DISABLEDXMAXIMIZEDWINDOWEDMODE", false), None);
        assert_eq!(with_fso_flag("~ disabledxmaximizedwindowedmode", true).as_deref(), Some("~ DISABLEDXMAXIMIZEDWINDOWEDMODE"));
    }
}
