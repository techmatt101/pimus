#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agents;
mod applications;
mod config;
mod desktop;
mod discord_voice;
mod plugin_credentials;
mod plugin_menu;
mod plugin_tools;
mod shortcuts;
mod usb;

use std::sync::Mutex;
use tauri::{
    ipc::Channel,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    AppHandle, Manager, State,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

struct Tray {
    status: MenuItem<tauri::Wry>,
    profiles: Submenu<tauri::Wry>,
    playground: CheckMenuItem<tauri::Wry>,
    login: CheckMenuItem<tauri::Wry>,
    events: Mutex<Option<Channel<String>>>,
}

#[tauri::command]
fn register_tray(tray: State<'_, Tray>, events: Channel<String>) -> Result<bool, String> {
    *tray.events.lock().map_err(|error| error.to_string())? = Some(events);
    tray.playground
        .is_checked()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn tray_status(tray: State<'_, Tray>, status: String) -> Result<(), String> {
    tray.status
        .set_text(status)
        .map_err(|error| error.to_string())
}

#[derive(serde::Deserialize)]
struct ProfileChoice {
    id: String,
    label: String,
}

#[tauri::command]
fn tray_profiles(
    app: AppHandle,
    tray: State<'_, Tray>,
    profiles: Vec<ProfileChoice>,
    active: String,
) -> tauri::Result<()> {
    let mut items = Vec::new();
    for profile in profiles {
        let label = if profile.id == active {
            format!("✓ {}", profile.label)
        } else {
            profile.label
        };
        items.push(MenuItem::with_id(
            &app,
            format!("profile:{}", profile.id),
            label.replace('&', "&&"),
            true,
            None::<&str>,
        )?);
    }
    for item in tray.profiles.items()? {
        tray.profiles.remove(&item)?;
    }
    for item in &items {
        tray.profiles.append(item)?;
    }
    if !items.is_empty() {
        tray.profiles.append(&PredefinedMenuItem::separator(&app)?)?;
    }
    tray.profiles.append(&manage_profiles(&app)?)?;
    Ok(())
}

fn manage_profiles(app: &AppHandle) -> tauri::Result<MenuItem<tauri::Wry>> {
    MenuItem::with_id(app, "profiles", "Manage profiles", true, None::<&str>)
}

#[tauri::command]
fn open_settings(app: AppHandle) -> Result<(), String> {
    config::open(&app, "settings")
}

#[tauri::command]
fn open_url(url: String, chrome: bool) -> Result<(), String> {
    let web = url.starts_with("https://") || url.starts_with("http://");
    if !web && (chrome || !steam_game_url(&url)) {
        return Err("Enter a web address or a Steam game launch URL.".into());
    }
    if chrome {
        return open_chrome(&url);
    }
    open::that_detached(url).map_err(|error| error.to_string())
}

fn steam_game_url(url: &str) -> bool {
    url.strip_prefix("steam://rungameid/").is_some_and(|id| {
        id.bytes().all(|byte| byte.is_ascii_digit()) && id.parse::<u32>().is_ok_and(|id| id > 0)
    })
}

#[cfg(test)]
#[test]
fn steam_launch_only_accepts_a_numeric_app_id() {
    assert!(steam_game_url("steam://rungameid/427520"));
    assert!(!steam_game_url("steam://rungameid/0"));
    assert!(!steam_game_url("steam://rungameid/427520?arg=value"));
    assert!(!steam_game_url("steam://install/427520"));
}

#[cfg(target_os = "macos")]
fn open_chrome(url: &str) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        .args(["-a", "Google Chrome", url])
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("Google Chrome could not be opened.".into())
    }
}

#[cfg(target_os = "windows")]
fn open_chrome(url: &str) -> Result<(), String> {
    let chrome = ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(|root| std::path::PathBuf::from(root).join(r"Google\Chrome\Application\chrome.exe"))
        .find(|path| path.is_file())
        .ok_or("Google Chrome could not be found.")?;
    std::process::Command::new(chrome)
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn open_chrome(_url: &str) -> Result<(), String> {
    Err("Chrome launching is supported on Windows and macOS.".into())
}

fn on_menu(app: &AppHandle, event: tauri::menu::MenuEvent) {
    let tray = app.state::<Tray>();
    match event.id.as_ref() {
        "settings" | "profiles" | "plugins" => {
            if let Err(error) = config::open(app, event.id.as_ref()) {
                let _ = tray.status.set_text(error);
            }
        }
        action
            if action.starts_with("profile:")
                || action.starts_with("plugin:")
                || matches!(action, "reload" | "playground") =>
        {
            if let Ok(events) = tray.events.lock() {
                if let Some(events) = events.as_ref() {
                    let action = if action != "playground" {
                        action
                    } else if tray.playground.is_checked().unwrap_or(false) {
                        let _ = open::that_detached("http://127.0.0.1:8787/");
                        "playground"
                    } else {
                        "usb"
                    };
                    let _ = events.send(action.to_owned());
                }
            }
        }
        "login" => {
            let autolaunch = app.autolaunch();
            let wanted = tray.login.is_checked().unwrap_or(false);
            let result = if wanted {
                autolaunch.enable()
            } else {
                autolaunch.disable()
            };
            if let Err(error) = result {
                let _ = tray.login.set_checked(autolaunch.is_enabled().unwrap_or(false));
                let _ = tray
                    .status
                    .set_text(format!("Could not change Open at login: {error}"));
            }
        }
        "quit" => app.exit(0),
        _ => {}
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {}))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .manage(usb::Connection::default())
        .manage(config::PluginDirectory::default())
        .manage(agents::AgentSessions::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let status =
                MenuItem::with_id(app, "status", "Starting Pimus Remote…", false, None::<&str>)?;
            let profiles = Submenu::with_id_and_items(
                app,
                "switch-profile",
                "Profiles",
                true,
                &[&manage_profiles(app.handle())?],
            )?;
            let edit_settings =
                MenuItem::with_id(app, "settings", "Edit settings.yml", true, None::<&str>)?;
            let reload =
                MenuItem::with_id(app, "reload", "Reload configuration", true, None::<&str>)?;
            let playground = CheckMenuItem::with_id(
                app,
                "playground",
                "Use playground",
                true,
                std::env::args_os().any(|arg| arg == "--playground"),
                None::<&str>,
            )?;
            let debug = Submenu::with_items(app, "Debug", true, &[&playground])?;
            let login = CheckMenuItem::with_id(
                app,
                "login",
                "Open at login",
                true,
                app.autolaunch().is_enabled().unwrap_or(false),
                None::<&str>,
            )?;
            let settings =
                Submenu::with_items(app, "Settings", true, &[&edit_settings, &reload, &login])?;
            let plugins = Submenu::with_items(
                app,
                "Plugins",
                true,
                &[&plugin_menu::manage_plugins(app.handle())?],
            )?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Pimus Remote", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &status,
                    &profiles,
                    &plugins,
                    &separator,
                    &settings,
                    &debug,
                    &quit,
                ],
            )?;
            app.manage(plugin_menu::PluginMenus(plugins));
            app.manage(Tray {
                status,
                profiles,
                playground,
                login,
                events: Mutex::new(None),
            });
            let tray = TrayIconBuilder::new();
            #[cfg(target_os = "macos")]
            let tray = tray.icon_templated(tauri::include_image!("./icons/tray-template.png"));
            #[cfg(not(target_os = "macos"))]
            let tray = tray.icon(app.default_window_icon().expect("bundled app icon").clone());
            tray.tooltip("Pimus Remote")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(on_menu)
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            usb::ports,
            usb::connect,
            usb::disconnect,
            usb::send,
            config::read_config,
            plugin_credentials::read_plugin_secret,
            plugin_credentials::write_plugin_secret,
            plugin_menu::tray_plugin_menus,
            open_settings,
            config::initialize_profiles,
            config::read_plugins,
            config::read_plugin_data,
            plugin_tools::run_plugin_tool,
            applications::read_application,
            applications::open_application,
            discord_voice::discord_voice_state,
            discord_voice::toggle_discord_voice,
            shortcuts::press_shortcut,
            register_tray,
            tray_status,
            tray_profiles,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("could not start Pimus Remote");
}
