//! Installed games from the Steam, Epic Games and GOG libraries (their own manifests and registry entries;
//! nothing is downloaded). Each game gets the .exe files that may be the real game process, best guess first.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    /// "steam:730", "epic:<AppName>", "gog:<id>".
    pub id: String,
    pub store: &'static str,
    pub name: String,
    pub install_dir: String,
    pub size_bytes: Option<u64>,
    /// Steam app id, for the cover image.
    pub steam_app_id: Option<u32>,
    /// Unix seconds of the last update (Steam) or install, when known.
    pub updated_at: Option<u64>,
    /// Possible game executables (full paths), most likely first.
    pub exes: Vec<String>,
    #[serde(skip)]
    launch: String,
}

/// The last scan, so launching and opening folders only accept games we found.
fn cache() -> &'static Mutex<Vec<Game>> {
    static C: Mutex<Vec<Game>> = Mutex::new(Vec::new());
    &C
}

pub fn scan() -> Vec<Game> {
    let mut games: Vec<Game> = steam().into_iter().chain(epic()).chain(gog()).collect();
    games.sort_by_key(|g| g.name.to_lowercase());
    // The same folder can be registered twice (e.g. a game linked to two stores): keep one.
    games.dedup_by(|a, b| a.install_dir.eq_ignore_ascii_case(&b.install_dir));
    *cache().lock().unwrap_or_else(|e| e.into_inner()) = games.clone();
    games
}

fn find(id: &str) -> Result<Game, String> {
    cache().lock().unwrap_or_else(|e| e.into_inner()).iter().find(|g| g.id == id).cloned().ok_or_else(|| "Unknown game; refresh the list".into())
}

/// Starts the game the way its store does (store URI), or its executable for GOG.
pub fn launch(id: &str) -> Result<(), String> {
    super::system::shell_open(&find(id)?.launch)
}

pub fn open_folder(id: &str) -> Result<(), String> {
    super::system::shell_open(&find(id)?.install_dir)
}

// ---- Steam ----

/// Values of `"key" "value"` lines in Valve's text KeyValues format (libraryfolders.vdf, appmanifest_*.acf).
fn vdf_values<'a>(text: &'a str, key: &str) -> Vec<String> {
    let quoted = format!("\"{key}\"");
    text.lines()
        .filter_map(|l| {
            let rest = l.trim().strip_prefix(quoted.as_str())?.trim();
            let inner = rest.strip_prefix('"')?.strip_suffix('"')?;
            Some(inner.replace("\\\\", "\\").replace("\\\"", "\""))
        })
        .collect()
}

fn vdf_value(text: &str, key: &str) -> Option<String> {
    vdf_values(text, key).into_iter().next()
}

/// Steam's own tools that sit in the library like games.
fn steam_tool(app_id: u32, name: &str) -> bool {
    const IDS: [u32; 6] = [228980, 250820, 1070560, 1391110, 1628350, 1493710];
    const WORDS: [&str; 6] = ["redistributable", "steamworks", "proton", "steam linux runtime", "steamvr", "dedicated server"];
    let lower = name.to_lowercase();
    IDS.contains(&app_id) || WORDS.iter().any(|w| lower.contains(w))
}

fn steam() -> Vec<Game> {
    let Ok(root) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam").and_then(|k| k.get_value::<String, _>("SteamPath")) else {
        return vec![];
    };
    steam_at(&PathBuf::from(root.replace('/', "\\")))
}

/// Every installed game in the Steam libraries of the Steam folder `root`.
fn steam_at(root: &Path) -> Vec<Game> {
    let mut libraries = vec![root.to_path_buf()];
    if let Ok(text) = std::fs::read_to_string(root.join(r"steamapps\libraryfolders.vdf")) {
        libraries.extend(vdf_values(&text, "path").into_iter().map(PathBuf::from));
    }
    libraries.dedup_by(|a, b| a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()));

    let mut out = Vec::new();
    for lib in libraries {
        let apps = lib.join("steamapps");
        let Ok(entries) = std::fs::read_dir(&apps) else { continue };
        for e in entries.flatten() {
            let file = e.file_name().to_string_lossy().to_string();
            if !(file.starts_with("appmanifest_") && file.ends_with(".acf")) {
                continue;
            }
            let Ok(text) = std::fs::read_to_string(e.path()) else { continue };
            let (Some(app_id), Some(name), Some(dir)) = (vdf_value(&text, "appid").and_then(|v| v.parse::<u32>().ok()), vdf_value(&text, "name"), vdf_value(&text, "installdir")) else {
                continue;
            };
            // StateFlags bit 4: fully installed (not queued, not half downloaded).
            let installed = vdf_value(&text, "StateFlags").and_then(|v| v.parse::<u32>().ok()).is_some_and(|f| f & 4 != 0);
            if !installed || steam_tool(app_id, &name) {
                continue;
            }
            let install_dir = apps.join("common").join(&dir);
            out.push(Game {
                id: format!("steam:{app_id}"),
                store: "steam",
                exes: executables(&install_dir),
                install_dir: install_dir.to_string_lossy().into_owned(),
                size_bytes: vdf_value(&text, "SizeOnDisk").and_then(|v| v.parse().ok()).filter(|&s: &u64| s > 0),
                steam_app_id: Some(app_id),
                updated_at: vdf_value(&text, "LastUpdated").and_then(|v| v.parse().ok()).filter(|&t: &u64| t > 0),
                name,
                launch: format!("steam://rungameid/{app_id}"),
            });
        }
    }
    out
}

// ---- Epic Games ----

fn epic() -> Vec<Game> {
    let data = std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".into());
    let Ok(entries) = std::fs::read_dir(Path::new(&data).join(r"Epic\EpicGamesLauncher\Data\Manifests")) else {
        return vec![];
    };
    let mut out = Vec::new();
    for e in entries.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "item")) {
        let Ok(v) = std::fs::read_to_string(e.path()).map_err(|_| ()).and_then(|t| serde_json::from_str::<serde_json::Value>(&t).map_err(|_| ())) else {
            continue;
        };
        let s = |k: &str| v[k].as_str().unwrap_or_default().to_string();
        // Unreal Engine and other tools are "applications", not "games".
        let is_game = v["AppCategories"].as_array().is_some_and(|c| c.iter().any(|x| x == "games"));
        if !is_game || v["bIsIncompleteInstall"].as_bool() == Some(true) || s("InstallLocation").is_empty() {
            continue;
        }
        let install_dir = PathBuf::from(s("InstallLocation"));
        let mut exes = executables(&install_dir);
        // The manifest names the launch exe; it goes first (the shipping exe it starts stays in the list).
        let main = install_dir.join(s("LaunchExecutable"));
        if main.extension().is_some_and(|x| x.eq_ignore_ascii_case("exe")) && main.is_file() {
            let main = main.to_string_lossy().into_owned();
            exes.retain(|x| !x.eq_ignore_ascii_case(&main));
            exes.insert(if exes.first().is_some_and(|x| x.to_lowercase().contains("-shipping")) { 1 } else { 0 }, main);
        }
        out.push(Game {
            id: format!("epic:{}", s("AppName")),
            store: "epic",
            name: s("DisplayName"),
            install_dir: install_dir.to_string_lossy().into_owned(),
            size_bytes: v["InstallSize"].as_u64().filter(|&b| b > 0),
            steam_app_id: None,
            updated_at: None,
            exes,
            launch: format!("com.epicgames.launcher://apps/{}%3A{}%3A{}?action=launch&silent=true", s("CatalogNamespace"), s("CatalogItemId"), s("AppName")),
        });
    }
    out
}

// ---- GOG ----

fn gog() -> Vec<Game> {
    let Ok(games) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\WOW6432Node\GOG.com\Games") else {
        return vec![];
    };
    let mut out = Vec::new();
    for id in games.enum_keys().flatten() {
        let Ok(k) = games.open_subkey(&id) else { continue };
        let get = |n: &str| k.get_value::<String, _>(n).unwrap_or_default();
        // DLCs are registered too, pointing at their base game.
        if !get("dependsOn").is_empty() || get("path").is_empty() {
            continue;
        }
        let install_dir = PathBuf::from(get("path"));
        let mut exes = executables(&install_dir);
        let main = get("exe");
        if !main.is_empty() && Path::new(&main).is_file() {
            exes.retain(|x| !x.eq_ignore_ascii_case(&main));
            exes.insert(0, main.clone());
        }
        let Some(launch) = exes.first().cloned() else { continue };
        out.push(Game {
            id: format!("gog:{id}"),
            store: "gog",
            name: get("gameName"),
            install_dir: install_dir.to_string_lossy().into_owned(),
            size_bytes: None,
            steam_app_id: None,
            updated_at: None,
            exes,
            launch,
        });
    }
    out
}

// ---- finding the game's .exe ----

/// Helpers, installers and anti-cheat that ship next to games.
const NOT_THE_GAME: [&str; 14] = ["unins", "setup", "install", "redist", "vc_", "dxsetup", "crash", "report", "helper", "eac", "battleye", "beservice", "cefprocess", "dotnet"];
/// Folders that never hold the game's own exe.
const SKIP_DIRS: [&str; 9] = ["_commonredist", "redist", "redistributables", "directx", "easyanticheat", "battleye", "support", "__installer", "engine"];

fn executables(dir: &Path) -> Vec<String> {
    let mut found: Vec<(String, u64)> = Vec::new();
    walk(dir, 0, &mut found);
    found.sort_by(|a, b| score(b).cmp(&score(a)).then(b.1.cmp(&a.1)));
    found.into_iter().map(|(p, _)| p).take(8).collect()
}

fn walk(dir: &Path, depth: u32, out: &mut Vec<(String, u64)>) {
    // shortcut: 4 levels and 200 exes are enough for every common layout; deeper exes are not offered.
    if depth > 4 || out.len() >= 200 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        let name = e.file_name().to_string_lossy().to_lowercase();
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_dir() {
            if !SKIP_DIRS.contains(&name.as_str()) {
                walk(&path, depth + 1, out);
            }
        } else if name.ends_with(".exe") && !NOT_THE_GAME.iter().any(|w| name.contains(w)) {
            out.push((path.to_string_lossy().into_owned(), e.metadata().map(|m| m.len()).unwrap_or(0)));
        }
    }
}

/// Unreal Engine games run as "<Name>-Win64-Shipping.exe" behind a small launcher exe; 64-bit builds beat 32-bit ones.
fn score((path, _): &(String, u64)) -> u8 {
    let p = path.to_lowercase();
    let mut s: u8 = 0;
    if p.contains("-shipping") {
        s += 4;
    }
    if p.contains("win64") || p.contains("x64") {
        s += 2;
    }
    if p.contains("launcher") {
        s = s.saturating_sub(1);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_vdf_values() {
        let text = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\Games\"\n\t}\n}";
        assert_eq!(vdf_values(text, "path"), vec![r"C:\Program Files (x86)\Steam", r"D:\Games"]);
        let acf = "\"AppState\"\n{\n\t\"appid\"\t\t\"730\"\n\t\"name\"\t\t\"Counter-Strike 2\"\n\t\"StateFlags\"\t\t\"4\"\n}";
        assert_eq!(vdf_value(acf, "appid").as_deref(), Some("730"));
        assert_eq!(vdf_value(acf, "name").as_deref(), Some("Counter-Strike 2"));
        assert_eq!(vdf_value(acf, "missing"), None);
    }

    #[test]
    fn skips_steam_tools() {
        assert!(steam_tool(228980, "Steamworks Common Redistributables"));
        assert!(steam_tool(1, "Proton 9.0"));
        assert!(!steam_tool(730, "Counter-Strike 2"));
    }

    #[test]
    fn shipping_exe_wins() {
        let mut v = vec![(r"C:\G\Game.exe".to_string(), 300), (r"C:\G\Game\Binaries\Win64\Game-Win64-Shipping.exe".to_string(), 100)];
        v.sort_by(|a, b| score(b).cmp(&score(a)).then(b.1.cmp(&a.1)));
        assert!(v[0].0.contains("Shipping"));
    }

    #[test]
    fn reads_a_steam_library() {
        let root = std::env::temp_dir().join(format!("sc-steam-test-{}", std::process::id()));
        let lib2 = root.join("lib2");
        let game = lib2.join(r"steamapps\common\My Game");
        std::fs::create_dir_all(game.join(r"Game\Binaries\Win64")).unwrap();
        std::fs::create_dir_all(game.join("_CommonRedist")).unwrap();
        std::fs::create_dir_all(root.join("steamapps")).unwrap();
        // The vdf escapes backslashes.
        let esc = lib2.to_string_lossy().replace('\\', r"\\");
        std::fs::write(root.join(r"steamapps\libraryfolders.vdf"), format!("\"libraryfolders\"\n{{\n\t\"1\"\n\t{{\n\t\t\"path\"\t\t\"{esc}\"\n\t}}\n}}")).unwrap();
        let manifest = |id: u32, name: &str, dir: &str, flags: u32| {
            format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"{id}\"\n\t\"name\"\t\t\"{name}\"\n\t\"installdir\"\t\t\"{dir}\"\n\t\"StateFlags\"\t\t\"{flags}\"\n\t\"SizeOnDisk\"\t\t\"1234\"\n}}")
        };
        std::fs::write(lib2.join(r"steamapps\appmanifest_10.acf"), manifest(10, "My Game", "My Game", 4)).unwrap();
        std::fs::write(lib2.join(r"steamapps\appmanifest_228980.acf"), manifest(228980, "Steamworks Common Redistributables", "Steamworks Shared", 4)).unwrap();
        std::fs::write(lib2.join(r"steamapps\appmanifest_20.acf"), manifest(20, "Half Downloaded", "Half", 1026)).unwrap();
        std::fs::write(game.join("MyGame.exe"), [0u8; 10]).unwrap();
        std::fs::write(game.join(r"Game\Binaries\Win64\MyGame-Win64-Shipping.exe"), [0u8; 5]).unwrap();
        std::fs::write(game.join("unins000.exe"), [0u8; 50]).unwrap();
        std::fs::write(game.join(r"_CommonRedist\vcredist.exe"), [0u8; 50]).unwrap();

        let games = steam_at(&root);
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(games.len(), 1, "tools and unfinished installs are skipped: {games:?}");
        let g = &games[0];
        assert_eq!((g.id.as_str(), g.name.as_str(), g.size_bytes, g.steam_app_id), ("steam:10", "My Game", Some(1234), Some(10)));
        assert_eq!(g.exes.len(), 2, "no uninstaller or redistributable: {:?}", g.exes);
        assert!(g.exes[0].ends_with("MyGame-Win64-Shipping.exe"), "{:?}", g.exes);
        assert_eq!(g.launch, "steam://rungameid/10");
    }

    /// Lists what this PC has: `cargo test games_probe -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn games_probe() {
        for g in scan() {
            println!("{} [{}] {:?} {:?}\n   {:?}", g.name, g.id, g.size_bytes, g.install_dir, g.exes.first());
        }
    }
}
