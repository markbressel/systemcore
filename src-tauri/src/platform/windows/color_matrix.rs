//! Whole-screen color matrix (Windows Magnification API, the same as Settings > Accessibility > Color filters):
//! saturation on any graphics card, and color-vision correction for protanopia, deuteranopia and tritanopia.
//! The effect lasts while SystemCore runs and disappears when it quits.
//!
//! Correction is "daltonization": simulate what the viewer cannot see (Machado et al. 2009, full severity),
//! and move that lost difference into channels they can tell apart.

use serde::Deserialize;
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use windows::Win32::UI::Magnification::{MagInitialize, MagSetFullscreenColorEffect, MAGCOLOREFFECT};

type M3 = [[f32; 3]; 3];

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColorFilter {
    /// 0..2, 1 = unchanged.
    pub saturation: f32,
    /// "none", "protan", "deutan" or "tritan".
    pub vision: VisionMode,
    /// 0..1 strength of the correction.
    pub strength: f32,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum VisionMode {
    None,
    Protan,
    Deutan,
    Tritan,
}

const I: M3 = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];

fn mul(a: &M3, b: &M3) -> M3 {
    let mut out = [[0.0; 3]; 3];
    for (r, row) in out.iter_mut().enumerate() {
        for (c, v) in row.iter_mut().enumerate() {
            *v = (0..3).map(|k| a[r][k] * b[k][c]).sum();
        }
    }
    out
}

/// What a viewer with this color vision deficiency sees (column vectors: rgb' = S · rgb).
fn simulation(v: VisionMode) -> M3 {
    match v {
        VisionMode::None => I,
        VisionMode::Protan => [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
        VisionMode::Deutan => [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
        VisionMode::Tritan => [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
    }
}

/// Where the lost difference goes: red-green losses into green and blue; blue-yellow losses into red and green.
fn shift(v: VisionMode) -> M3 {
    match v {
        VisionMode::Tritan => [[1.0, 0.0, 0.7], [0.0, 1.0, 0.7], [0.0, 0.0, 0.0]],
        _ => [[0.0, 0.0, 0.0], [0.7, 1.0, 0.0], [0.7, 0.0, 1.0]],
    }
}

/// The combined 3×3 matrix (column vectors): correction first, then saturation.
pub fn matrix(f: &ColorFilter) -> M3 {
    let k = f.strength.clamp(0.0, 1.0);
    let sim = simulation(f.vision);
    let sh = shift(f.vision);
    // C = I + k · Shift · (I − S)
    let lost: M3 = std::array::from_fn(|r| std::array::from_fn(|c| I[r][c] - sim[r][c]));
    let moved = mul(&sh, &lost);
    let correct: M3 = std::array::from_fn(|r| std::array::from_fn(|c| I[r][c] + k * moved[r][c]));
    // Saturation: blend between the luminance (Rec. 709) and the color itself.
    let s = f.saturation.clamp(0.0, 2.0);
    const L: [f32; 3] = [0.2126, 0.7152, 0.0722];
    let sat: M3 = std::array::from_fn(|r| std::array::from_fn(|c| (1.0 - s) * L[c] + if r == c { s } else { 0.0 }));
    if f.vision == VisionMode::None { sat } else { mul(&sat, &correct) }
}

/// The 5×5 row-vector form the Magnification API takes ([r g b a 1] · M).
fn effect(m: &M3) -> MAGCOLOREFFECT {
    let mut t = [0.0f32; 25];
    for r in 0..3 {
        for c in 0..3 {
            t[c * 5 + r] = m[r][c]; // transpose
        }
    }
    t[3 * 5 + 3] = 1.0;
    t[4 * 5 + 4] = 1.0;
    MAGCOLOREFFECT { transform: t }
}

/// The Magnification API wants all calls on the thread that initialized it: one worker thread owns it.
fn worker() -> &'static Mutex<Sender<(M3, Sender<Result<(), String>>)>> {
    static W: OnceLock<Mutex<Sender<(M3, Sender<Result<(), String>>)>>> = OnceLock::new();
    W.get_or_init(|| {
        let (tx, rx) = channel::<(M3, Sender<Result<(), String>>)>();
        std::thread::spawn(move || {
            let ready = unsafe { MagInitialize() }.as_bool();
            for (m, reply) in rx {
                let r = if !ready {
                    Err("Windows' screen color filter is not available".into())
                } else if unsafe { MagSetFullscreenColorEffect(&effect(&m)) }.as_bool() {
                    Ok(())
                } else {
                    Err("Windows did not accept the screen color filter".into())
                };
                let _ = reply.send(r);
            }
        });
        Mutex::new(tx)
    })
}

/// Applies the filter to every screen (an unchanged filter clears it).
pub fn apply(f: &ColorFilter) -> Result<(), String> {
    let (reply, wait) = channel();
    worker().lock().unwrap_or_else(|e| e.into_inner()).send((matrix(f), reply)).map_err(|e| e.to_string())?;
    wait.recv_timeout(std::time::Duration::from_secs(3)).map_err(|_| "The screen color filter did not respond".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const OFF: ColorFilter = ColorFilter { saturation: 1.0, vision: VisionMode::None, strength: 1.0 };

    fn close(a: &M3, b: &M3) -> bool {
        a.iter().flatten().zip(b.iter().flatten()).all(|(x, y)| (x - y).abs() < 1e-4)
    }

    #[test]
    fn neutral_is_identity() {
        assert!(close(&matrix(&OFF), &I));
        assert!(close(&matrix(&ColorFilter { vision: VisionMode::Deutan, strength: 0.0, ..OFF }), &I), "zero strength changes nothing");
    }

    #[test]
    fn grays_stay_gray() {
        // Every row of the saturation matrix sums to 1, so white stays white and grays stay gray.
        for s in [0.0, 0.5, 1.5, 2.0] {
            let m = matrix(&ColorFilter { saturation: s, ..OFF });
            for row in m {
                assert!((row.iter().sum::<f32>() - 1.0).abs() < 1e-4);
            }
        }
        let gray = matrix(&ColorFilter { saturation: 0.0, ..OFF });
        assert!(gray.iter().all(|row| (row[0] - 0.2126).abs() < 1e-4), "no saturation: luminance only");
    }

    #[test]
    fn correction_moves_red_green_difference_into_blue() {
        let m = matrix(&ColorFilter { vision: VisionMode::Deutan, ..OFF });
        // Pure red and pure green differ in blue after correction, which a deuteranope can see.
        let blue_of = |rgb: [f32; 3]| (0..3).map(|c| m[2][c] * rgb[c]).sum::<f32>();
        assert!((blue_of([1.0, 0.0, 0.0]) - blue_of([0.0, 1.0, 0.0])).abs() > 0.2);
    }

    /// Applies an almost invisible filter (99 % saturation) and clears it: `cargo test filter_roundtrip -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn filter_roundtrip() {
        println!("set: {:?}", apply(&ColorFilter { saturation: 0.99, ..OFF }));
        println!("clear: {:?}", apply(&OFF));
        for d in crate::platform::windows::display::list() {
            let m = crate::platform::windows::display::modes(&d.id).unwrap();
            println!("{} current {:?} scaling {} ({} modes, e.g. {:?})", d.id, m.current, m.scaling, m.modes.len(), &m.modes[..m.modes.len().min(4)]);
        }
    }

    #[test]
    fn effect_layout() {
        let e = effect(&I);
        let expect: Vec<f32> = (0..25).map(|i| if i % 6 == 0 { 1.0 } else { 0.0 }).collect();
        assert_eq!(e.transform.to_vec(), expect, "identity stays identity in 5×5");
    }
}
