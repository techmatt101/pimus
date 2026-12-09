#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod usb;

use std::sync::Mutex;
use tauri::{
    ipc::Channel,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, State,
};

struct Tray {
    status: MenuItem<tauri::Wry>,
    playground: CheckMenuItem<tauri::Wry>,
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

#[tauri::command]
fn open_url(url: String, chrome: bool) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Enter an http:// or https:// address.".into());
    }
    if chrome {
        return open_chrome(&url);
    }
    open::that_detached(url).map_err(|error| error.to_string())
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
        "config" | "plugins" => {
            if let Err(error) = config::open(app, event.id.as_ref() == "plugins") {
                let _ = tray.status.set_text(error);
            }
        }
        "reload" | "playground" => {
            if let Ok(events) = tray.events.lock() {
                if let Some(events) = events.as_ref() {
                    let action = if event.id.as_ref() == "reload" {
                        "reload"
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
        "quit" => app.exit(0),
        _ => {}
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {}))
        .manage(usb::Connection::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let status =
                MenuItem::with_id(app, "status", "Starting Pimus Remote…", false, None::<&str>)?;
            let config = MenuItem::with_id(app, "config", "Open config.yml", true, None::<&str>)?;
            let plugins =
                MenuItem::with_id(app, "plugins", "Open plugins folder", true, None::<&str>)?;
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
            let separator = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Pimus Remote", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &status,
                    &separator,
                    &config,
                    &plugins,
                    &reload,
                    &playground,
                    &quit,
                ],
            )?;
            app.manage(Tray {
                status,
                playground,
                events: Mutex::new(None),
            });
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("bundled app icon").clone())
                .tooltip("Pimus Remote")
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
            register_tray,
            tray_status,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("could not start Pimus Remote");
}
