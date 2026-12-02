mod benchmark;
mod steam;
mod news;
mod feedback;
mod updater;
mod cleanup;
mod collector;
mod gamemode;
mod commands;
mod domain;
mod hardware;
mod history;
mod platform;
mod prefs;
mod session;
mod speedtest;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Command-line flag Windows autostart launches us with.
pub const AUTOSTART_ARG: &str = "--autostart";

/// Window creation deadlocks on the main thread, where tray and hotkey handlers run.
fn toggle_overlay_async(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = commands::overlay(&app, None);
    });
}

/// Tray menu entries, kept so their text can follow the UI language (see `set_tray_language`).
pub struct TrayItems([MenuItem<tauri::Wry>; 3]);

const TRAY_TEXT: [(&str, &str); 3] = [
    ("Open SystemCore", "SystemCore megnyitása"),
    ("Show / hide overlay\tCtrl+Shift+O", "Lebegő kijelző be/ki\tCtrl+Shift+O"),
    ("Quit SystemCore", "Kilépés a SystemCore-ból"),
];

/// The tray is built before the UI sends its settings, so the language is applied afterwards.
pub fn set_tray_language(app: &AppHandle, hu: bool) {
    if let Some(items) = app.try_state::<TrayItems>() {
        for (item, (en, hu_text)) in items.0.iter().zip(TRAY_TEXT) {
            let _ = item.set_text(if hu { hu_text } else { en });
        }
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let items = [
        MenuItem::with_id(app, "show", TRAY_TEXT[0].0, true, None::<&str>)?,
        MenuItem::with_id(app, "overlay", TRAY_TEXT[1].0, true, None::<&str>)?,
        MenuItem::with_id(app, "quit", TRAY_TEXT[2].0, true, None::<&str>)?,
    ];
    let menu = Menu::with_items(app, &[&items[0], &items[1], &PredefinedMenuItem::separator(app)?, &items[2]])?;
    app.manage(TrayItems(items));
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("SystemCore")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "show" => {
                let _ = commands::show_main_window(app);
            }
            "overlay" => toggle_overlay_async(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                let _ = commands::show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

pub fn run() {
    let overlay_hotkey = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyO);
    if platform::windows::system::elevate_at_start() {
        return;
    }
    platform::windows::system::wait_for_previous_instance();
    tauri::Builder::default()
        // Must be the first plugin: a second launch just brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = commands::show_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec![AUTOSTART_ARG])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, e| {
                    if *sc == overlay_hotkey && e.state() == ShortcutState::Pressed {
                        toggle_overlay_async(app);
                    }
                })
                .build(),
        )
        .manage(collector::Shared::default())
        .manage(prefs::SharedPrefs::default())
        .manage(history::SharedHistory::default())
        .manage(speedtest::SpeedTestState::default())
        .manage(benchmark::BenchmarkState::default())
        .setup(move |app| {
            let shared = app.state::<collector::Shared>().inner().clone();
            let prefs = app.state::<prefs::SharedPrefs>().inner().clone();
            let hist = app.state::<history::SharedHistory>().inner().clone();
            collector::spawn(app.handle().clone(), shared, prefs, hist);
            build_tray(app)?;
            // Start with Windows used to be a Run-key entry, which Windows skips for elevated apps: move it to the task.
            {
                use tauri_plugin_autostart::ManagerExt;
                let run_key = app.autolaunch();
                if platform::windows::system::is_elevated() && run_key.is_enabled().unwrap_or(false) && platform::windows::system::set_startup_task(true).is_ok() {
                    let _ = run_key.disable();
                }
            }
            // Another app may own the hotkey; the overlay stays reachable from the tray and the UI.
            if let Err(e) = app.global_shortcut().register(overlay_hotkey) {
                eprintln!("overlay hotkey unavailable: {e}");
            }
            // The main window starts hidden; a login launch leaves it to the UI (start in tray or not).
            if !commands::launched_at_login() {
                let _ = commands::show_main_window(app.handle());
            }
            Ok(())
        })
        // Closing the main window hides it (tray / overlay keep running) when the user wants that
        // or while the overlay is open; otherwise the app quits with its last window.
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                let app = w.app_handle();
                let to_tray = app.state::<prefs::SharedPrefs>().lock().is_ok_and(|p| p.close_to_tray);
                if w.label() == "main" && (to_tray || app.get_webview_window("overlay").is_some()) {
                    api.prevent_close();
                    let _ = w.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_latest,
            commands::get_hardware,
            commands::start_speed_test,
            commands::cancel_speed_test,
            commands::kill_process,
            commands::set_overlay,
            commands::show_main,
            commands::launched_at_login,
            commands::set_prefs,
            commands::open_process_location,
            commands::get_process_priority,
            commands::set_process_priority,
            commands::search_process,
            commands::list_startup_apps,
            commands::set_startup_enabled,
            commands::get_history,
            commands::get_history_fps_apps,
            commands::list_games,
            commands::get_network_choice,
            commands::set_network_choice,
            commands::launch_game,
            commands::open_game_folder,
            commands::get_game_tweaks,
            commands::set_game_tweaks,
            commands::is_elevated,
            commands::restart_as_admin,
            commands::save_report,
            commands::run_cpu_benchmark,
            commands::cancel_benchmark,
            steam::search_games,
            steam::game_requirements,
            news::fetch_news,
            news::open_link,
            feedback::send_feedback,
            updater::list_upgrades,
            updater::upgrade_size,
            updater::upgrade_package,
            updater::list_installed,
            updater::install_package,
            updater::download_installer,
            commands::scan_folder,
            commands::cleanup_targets,
            commands::clean_target,
            commands::reveal_path,
            commands::fso_status,
            commands::enable_fso,
            commands::list_rgb_devices,
            commands::list_peripherals,
            commands::device_report,
            commands::get_autostart,
            commands::get_run_as_admin,
            commands::set_run_as_admin,
            commands::set_autostart,
            commands::hardware_driver_status,
            commands::list_displays,
            commands::set_display_color,
            commands::set_display_hardware,
            commands::set_color_filter,
            commands::get_display_modes,
            commands::set_display_mode,
            commands::keep_display_mode,
            commands::revert_display_mode,
            commands::set_rgb_color,
            commands::list_fans,
            commands::set_fan_curve,
            commands::reset_fan,
            commands::board_temps
        ])
        .build(tauri::generate_context!())
        .expect("error while running SystemCore")
        .run(|_, e| {
            // A fan left at a fixed speed must not outlive SystemCore.
            if let tauri::RunEvent::Exit = e {
                platform::windows::fans::reset_all();
            }
        });
}
