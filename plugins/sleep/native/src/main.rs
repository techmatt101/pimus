use serde_json::Value;
use std::{error::Error, io};

#[cfg(windows)]
mod windows_sleep;

fn main() -> Result<(), Box<dyn Error>> {
    let request: Value = serde_json::from_reader(io::stdin().lock())?;
    if request.get("type").and_then(Value::as_str) != Some("sleep") {
        return Err("Unknown Sleep helper request.".into());
    }

    sleep()?;
    serde_json::to_writer(io::stdout().lock(), &serde_json::json!({"ok": true}))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn sleep() -> Result<(), Box<dyn Error>> {
    let output = std::process::Command::new("/usr/bin/pmset")
        .arg("sleepnow")
        .output()?;
    if !output.status.success() {
        return Err(format!("pmset sleepnow returned {}.", output.status).into());
    }
    Ok(())
}

#[cfg(windows)]
fn sleep() -> Result<(), Box<dyn Error>> {
    Ok(windows_sleep::sleep()?)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn sleep() -> Result<(), Box<dyn Error>> {
    Err("Sleep requires macOS or Windows.".into())
}
