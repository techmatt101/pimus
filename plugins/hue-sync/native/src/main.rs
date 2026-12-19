use serde_json::{json, Value};
use std::{
    error::Error,
    io,
    path::PathBuf,
    time::{Duration, Instant},
};

mod socket;
use socket::{Connect, Socket};

const DEFAULT_PORT: u16 = 24851;
const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
const FIRST_STATE_TIMEOUT: Duration = Duration::from_millis(1500);
const COMMAND_TIMEOUT: Duration = Duration::from_millis(2500);

fn main() -> Result<(), Box<dyn Error>> {
    let request: Value = serde_json::from_reader(io::stdin().lock())?;
    let command = match request.get("type").and_then(Value::as_str) {
        Some("open") => {
            serde_json::to_writer(io::stdout().lock(), &json!({"opened": open_app()}))?;
            return Ok(());
        }
        Some("state") => None,
        Some("start") => Some("start_sync"),
        Some("stop") => Some("stop_sync"),
        _ => return Err("Unknown Hue Sync helper request.".into()),
    };
    let settings = Settings::read();
    let response = match Socket::connect(settings.port, CONNECT_TIMEOUT)? {
        Connect::Refused => json!({"app": if settings.enabled == Some(false) { "remote-off" } else { "closed" }}),
        Connect::Open(mut socket) => {
            let result = exchange(&mut socket, command);
            socket.close();
            result?
        }
    };
    serde_json::to_writer(io::stdout().lock(), &response)?;
    Ok(())
}

/// Hue Sync announces its state on connect and again after every change.
fn exchange(socket: &mut Socket, command: Option<&str>) -> Result<Value, Box<dyn Error>> {
    let mut state = next_state(socket, Instant::now() + FIRST_STATE_TIMEOUT)?
        .ok_or("Hue Sync did not report its state.")?;
    if let Some(command) = command {
        socket.send(&json!({"command": command}).to_string())?;
        let wanted_syncing = command == "start_sync";
        let deadline = Instant::now() + COMMAND_TIMEOUT;
        while syncing(&state) != wanted_syncing {
            match next_state(socket, deadline)? {
                Some(next) => state = next,
                None => break,
            }
        }
    }
    Ok(json!({
        "app": "open",
        "state": state.get("state").cloned().unwrap_or(Value::Null),
        "mode": state.get("mode").cloned().unwrap_or(Value::Null),
        "intensity": state.get("intensity").cloned().unwrap_or(Value::Null),
        "brightness": state.get("bri").cloned().unwrap_or(Value::Null),
    }))
}

fn next_state(socket: &mut Socket, deadline: Instant) -> Result<Option<Value>, Box<dyn Error>> {
    while let Some(text) = socket.receive(deadline)? {
        let message: Value = serde_json::from_str(&text)?;
        if message.get("event").and_then(Value::as_str) == Some("app_state_update") {
            if let Some(data) = message.get("data").filter(|data| data.is_object()) {
                return Ok(Some(data.clone()));
            }
        }
    }
    Ok(None)
}

fn syncing(state: &Value) -> bool {
    state.get("state").and_then(Value::as_str) == Some("syncing")
}

/// Hue Sync registers no App Paths entry and is not on PATH, so it is found where its installer puts it.
#[cfg(windows)]
fn open_app() -> bool {
    use std::process::{Command, Stdio};
    ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(|dir| PathBuf::from(dir).join("Hue Sync").join("HueSync.exe"))
        .find(|path| path.is_file())
        .is_some_and(|path| {
            Command::new(&path)
                .current_dir(path.parent().unwrap_or(&path))
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .is_ok()
        })
}

#[cfg(target_os = "macos")]
fn open_app() -> bool {
    std::process::Command::new("/usr/bin/open")
        .args(["-a", "Hue Sync"])
        .status()
        .is_ok_and(|status| status.success())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn open_app() -> bool {
    false
}

/// What Hue Sync's own settings say about its remote-control server.
struct Settings {
    port: u16,
    enabled: Option<bool>,
}

impl Settings {
    fn read() -> Self {
        let app = config_paths()
            .into_iter()
            .find_map(|path| std::fs::read_to_string(path).ok())
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|config| config.get("App").cloned());
        Self::from_app(app.as_ref())
    }

    fn from_app(app: Option<&Value>) -> Self {
        let port = app
            .and_then(|app| app.get("PublicControlPort"))
            .and_then(Value::as_u64)
            .and_then(|port| u16::try_from(port).ok())
            .filter(|port| *port != 0)
            .unwrap_or(DEFAULT_PORT);
        let enabled = app.and_then(|app| app.get("PublicControlEnabled")).and_then(Value::as_bool);
        Settings { port, enabled }
    }
}

fn config_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if cfg!(windows) {
        if let Some(roaming) = std::env::var_os("APPDATA") {
            paths.push(PathBuf::from(roaming).join("HueSync").join("config.json"));
        }
    } else if let Some(home) = std::env::var_os("HOME") {
        let support = PathBuf::from(home).join("Library").join("Application Support");
        paths.push(support.join("HueSync").join("config.json"));
        paths.push(support.join("Signify").join("huesync").join("config.json"));
    }
    paths
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_remote_control_port_and_switch_from_hue_syncs_settings() {
        let settings = Settings::from_app(Some(&json!({"PublicControlEnabled": false, "PublicControlPort": 30000})));
        assert_eq!((settings.port, settings.enabled), (30000, Some(false)));
        let defaults = Settings::from_app(None);
        assert_eq!((defaults.port, defaults.enabled), (DEFAULT_PORT, None));
        let invalid = Settings::from_app(Some(&json!({"PublicControlPort": 70000})));
        assert_eq!(invalid.port, DEFAULT_PORT);
    }
}
