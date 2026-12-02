//! Which connection the internet uses when both a cable and Wi-Fi are up. Windows sends traffic through the
//! adapter with the lowest interface metric; preferring one gives it metric 1 (automatic metrics start at 5),
//! "automatic" hands the choice back to Windows. Needs administrator rights.

use super::wmi_sources::NetAdapter;
use windows::Win32::Foundation::ERROR_ACCESS_DENIED;
use windows::Win32::NetworkManagement::IpHelper::{GetIpInterfaceEntry, InitializeIpInterfaceEntry, SetIpInterfaceEntry, MIB_IPINTERFACE_ROW};
use windows::Win32::Networking::WinSock::{ADDRESS_FAMILY, AF_INET, AF_INET6};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

const KEY: &str = r"Software\SystemCore";
/// Name of the adapter SystemCore made preferred, so "automatic" restores exactly that one.
const VALUE: &str = "PreferredNetwork";
const PREFERRED_METRIC: u32 = 1;

/// Adapters the user can choose between: real cable or Wi-Fi hardware.
pub fn choosable(a: &NetAdapter) -> bool {
    !a.virtual_adapter && matches!(a.kind, "ethernet" | "wifi")
}

fn row(index: u32, family: ADDRESS_FAMILY) -> Option<MIB_IPINTERFACE_ROW> {
    // SAFETY: plain C struct; InitializeIpInterfaceEntry fills in the defaults the API expects.
    let mut r: MIB_IPINTERFACE_ROW = unsafe { std::mem::zeroed() };
    unsafe { InitializeIpInterfaceEntry(&mut r) };
    r.Family = family;
    r.InterfaceIndex = index;
    unsafe { GetIpInterfaceEntry(&mut r) }.ok().ok().map(|()| r)
}

/// Automatic metric (`preferred` false) or metric 1, for IPv4 and IPv6 (IPv6 may be switched off: skipped).
fn set_metric(index: u32, preferred: bool) -> Result<(), String> {
    let mut changed = false;
    for family in [AF_INET, AF_INET6] {
        let Some(mut r) = row(index, family) else { continue };
        r.UseAutomaticMetric = !preferred;
        if preferred {
            r.Metric = PREFERRED_METRIC;
        }
        // IPv4 rows come back with a site prefix length that SetIpInterfaceEntry then rejects.
        r.SitePrefixLength = 0;
        let e = unsafe { SetIpInterfaceEntry(&mut r) };
        if e == ERROR_ACCESS_DENIED {
            return Err("Run SystemCore as administrator to change this.".into());
        }
        e.ok().map_err(|e| e.message())?;
        changed = true;
    }
    if changed { Ok(()) } else { Err("This adapter has no IP settings to change.".into()) }
}

fn is_preferred(index: u32) -> bool {
    row(index, AF_INET).is_some_and(|r| !r.UseAutomaticMetric && r.Metric == PREFERRED_METRIC)
}

fn stored() -> Option<String> {
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(KEY).and_then(|k| k.get_value::<String, _>(VALUE)).ok()
}

/// The adapter SystemCore made preferred, if it still is (Windows or the user may have reset it).
pub fn preferred(adapters: &[NetAdapter]) -> Option<String> {
    let name = stored()?;
    adapters.iter().find(|a| a.name == name && is_preferred(a.interface_index)).map(|a| a.name.clone())
}

#[cfg(test)]
mod tests {
    /// Elevated shell, PC with a cable or Wi-Fi adapter whose metric is automatic. Prefers it, checks, restores:
    /// `cargo test prefer_roundtrip -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn prefer_roundtrip() {
        let adapters = super::super::wmi_sources::network_adapters().unwrap();
        let a = adapters.iter().find(|a| super::choosable(a) && a.connected).expect("a connected cable or Wi-Fi adapter");
        assert!(super::row(a.interface_index, super::AF_INET).unwrap().UseAutomaticMetric, "starts automatic");
        super::set_preferred(&adapters, Some(&a.name)).unwrap();
        assert_eq!(super::preferred(&adapters).as_deref(), Some(a.name.as_str()));
        super::set_preferred(&adapters, None).unwrap();
        assert_eq!(super::preferred(&adapters), None);
        assert!(super::row(a.interface_index, super::AF_INET).unwrap().UseAutomaticMetric, "automatic again");
        println!("prefer roundtrip on {}: ok", a.name);
    }
}

/// `name` None: let Windows decide again.
pub fn set_preferred(adapters: &[NetAdapter], name: Option<&str>) -> Result<(), String> {
    let target = match name {
        Some(n) => Some(adapters.iter().find(|a| a.name == n && choosable(a)).ok_or("That network adapter is gone; refresh the page.")?),
        None => None,
    };
    // Undo our previous choice first, so only one adapter is ever forced.
    if let Some(prev) = stored().and_then(|p| adapters.iter().find(|a| a.name == p)) {
        if target.is_none_or(|t| t.name != prev.name) {
            set_metric(prev.interface_index, false)?;
        }
    }
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(KEY).map_err(|e| e.to_string())?;
    match target {
        Some(t) => {
            set_metric(t.interface_index, true)?;
            key.set_value(VALUE, &t.name).map_err(|e| e.to_string())
        }
        None => match key.delete_value(VALUE) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        },
    }
}
