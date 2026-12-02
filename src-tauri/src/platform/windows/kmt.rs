//! GPU sensors for any vendor (AMD, Intel, NVIDIA) from the kernel graphics interface Task Manager uses.
//! Needs WDDM 2.4+ and a driver that reports them; no administrator rights. Fills in what NVML gives on NVIDIA.

use std::ffi::c_void;
use windows::Wdk::Graphics::Direct3D::{
    D3DKMTCloseAdapter, D3DKMTEnumAdapters2, D3DKMTQueryAdapterInfo, D3DKMT_ADAPTERADDRESS, D3DKMT_ADAPTERINFO, D3DKMT_ADAPTER_PERFDATA,
    D3DKMT_CLOSEADAPTER, D3DKMT_ENUMADAPTERS2, D3DKMT_NODE_PERFDATA, D3DKMT_QUERYADAPTERINFO, KMTQAITYPE_ADAPTERADDRESS,
    KMTQAITYPE_ADAPTERPERFDATA, KMTQAITYPE_NODEPERFDATA, KMTQUERYADAPTERINFOTYPE,
};

#[derive(Debug, Default)]
pub struct KmtGpu {
    pub bus: u32,
    pub device: u32,
    pub temperature_c: Option<f32>,
    pub fan_rpm: Option<u32>,
    pub core_clock_mhz: Option<u64>,
    pub max_core_clock_mhz: Option<u64>,
    pub memory_clock_mhz: Option<u64>,
}

/// One reading per adapter that has a PCI address (skips software adapters like Microsoft Basic Render).
pub fn read_all() -> Vec<KmtGpu> {
    let mut e = D3DKMT_ENUMADAPTERS2::default();
    if unsafe { D3DKMTEnumAdapters2(&mut e) }.is_err() || e.NumAdapters == 0 {
        return vec![];
    }
    let mut list = vec![D3DKMT_ADAPTERINFO::default(); e.NumAdapters as usize];
    e.pAdapters = list.as_mut_ptr();
    if unsafe { D3DKMTEnumAdapters2(&mut e) }.is_err() {
        return vec![];
    }
    list.truncate(e.NumAdapters as usize);
    let out = list.iter().filter_map(|a| read(a.hAdapter)).collect();
    // The enumeration opened a handle per adapter.
    for a in &list {
        let _ = unsafe { D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER { hAdapter: a.hAdapter }) };
    }
    out
}

fn query<T>(adapter: u32, kind: KMTQUERYADAPTERINFOTYPE, mut v: T) -> Option<T> {
    let mut q = D3DKMT_QUERYADAPTERINFO {
        hAdapter: adapter,
        Type: kind,
        pPrivateDriverData: &mut v as *mut T as *mut c_void,
        PrivateDriverDataSize: std::mem::size_of::<T>() as u32,
    };
    unsafe { D3DKMTQueryAdapterInfo(&mut q) }.is_ok().then_some(v)
}

fn read(adapter: u32) -> Option<KmtGpu> {
    // Software adapters (Microsoft Basic Render) report bus 0xFFFFFFFF.
    let addr = query(adapter, KMTQAITYPE_ADAPTERADDRESS, D3DKMT_ADAPTERADDRESS::default()).filter(|a| a.BusNumber != u32::MAX)?;
    // PhysicalAdapterIndex 0: the first (usually only) physical GPU behind this adapter.
    let perf = query(adapter, KMTQAITYPE_ADAPTERPERFDATA, D3DKMT_ADAPTER_PERFDATA::default());
    // Node 0 is the 3D engine: its clock is the GPU core clock.
    let node = query(adapter, KMTQAITYPE_NODEPERFDATA, D3DKMT_NODE_PERFDATA::default());
    Some(KmtGpu {
        bus: addr.BusNumber,
        device: addr.DeviceNumber,
        temperature_c: perf.and_then(|p| celsius(p.Temperature)),
        fan_rpm: perf.and_then(|p| fan_rpm(p.FanRPM, celsius(p.Temperature).is_some())),
        core_clock_mhz: node.and_then(|n| mhz(n.Frequency)),
        max_core_clock_mhz: node.and_then(|n| mhz(n.MaxFrequency)),
        memory_clock_mhz: perf.and_then(|p| mhz(p.MemoryFrequency)),
    })
}

/// 0 RPM is a stopped fan (zero-RPM mode, e.g. Radeon at idle) when the driver fills in the same report's
/// temperature; without one it means "not reported".
fn fan_rpm(rpm: u32, driver_reports: bool) -> Option<u32> {
    (rpm < 20_000 && (rpm > 0 || driver_reports)).then_some(rpm)
}

/// The driver reports tenths of a degree; 0 means "not reported".
fn celsius(deci: u32) -> Option<f32> {
    let t = deci as f32 / 10.0;
    (t > 0.0 && t < 150.0).then_some(t)
}

/// Hz to MHz; 0 means "not reported".
fn mhz(hz: u64) -> Option<u64> {
    let m = hz / 1_000_000;
    (m > 0 && m < 50_000).then_some(m)
}

#[cfg(test)]
mod tests {
    #[test]
    fn units() {
        assert_eq!(super::celsius(0), None, "not reported");
        assert_eq!(super::celsius(655), Some(65.5));
        assert_eq!(super::celsius(u32::MAX), None, "garbage");
        assert_eq!(super::mhz(0), None);
        assert_eq!(super::mhz(2_450_000_000), Some(2450));
    }

    #[test]
    fn stopped_fan_is_a_reading() {
        assert_eq!(super::fan_rpm(0, true), Some(0), "zero-RPM mode: the fan stands still");
        assert_eq!(super::fan_rpm(0, false), None, "driver does not report fans");
        assert_eq!(super::fan_rpm(1450, false), Some(1450));
        assert_eq!(super::fan_rpm(65_535, true), None, "garbage");
    }
}
