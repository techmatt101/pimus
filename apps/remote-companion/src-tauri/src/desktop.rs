use serde::Deserialize;
use std::{
    thread::sleep,
    time::{Duration, Instant},
};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);
const STARTUP_POLL: Duration = Duration::from_millis(250);
const STARTUP_SETTLE: Duration = Duration::from_millis(1500);

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DesktopApp {
    Discord,
}

#[derive(PartialEq, Eq)]
enum AppState {
    Closed,
    Starting,
    Ready,
}

impl DesktopApp {
    pub fn ensure_ready(&self, on_opening: impl FnOnce()) -> Result<(), String> {
        match self {
            Self::Discord => ensure_discord(on_opening),
        }
    }
}

fn ensure_discord(on_opening: impl FnOnce()) -> Result<(), String> {
    let state = discord_state()?;
    if state == AppState::Ready {
        return Ok(());
    }
    on_opening();
    if state == AppState::Closed {
        open_discord()?;
    }
    let start = Instant::now();
    let mut ready_at = None;
    while start.elapsed() < STARTUP_TIMEOUT {
        if discord_state()? == AppState::Ready {
            // The OS can report startup complete while Discord is still registering keybinds.
            if ready_at.get_or_insert_with(Instant::now).elapsed() >= STARTUP_SETTLE {
                return Ok(());
            }
        } else {
            ready_at = None;
        }
        sleep(STARTUP_POLL);
    }
    Err("Discord did not finish opening. Retry once Discord is ready.".into())
}

#[cfg(target_os = "macos")]
const DISCORD_BUNDLE: &str = "com.hnc.Discord";

#[cfg(target_os = "macos")]
fn discord_process() -> Option<(u32, bool)> {
    use objc2::rc::autoreleasepool;
    use objc2_app_kit::NSRunningApplication;
    use objc2_foundation::NSString;

    autoreleasepool(|_| {
        let id = NSString::from_str(DISCORD_BUNDLE);
        let app =
            NSRunningApplication::runningApplicationsWithBundleIdentifier(&id).firstObject()?;
        Some((
            app.processIdentifier().try_into().ok()?,
            app.isFinishedLaunching(),
        ))
    })
}

#[cfg(target_os = "macos")]
pub(crate) fn discord_process_ids() -> Result<Vec<u32>, String> {
    Ok(discord_process().map(|(pid, _)| pid).into_iter().collect())
}

#[cfg(target_os = "macos")]
fn discord_state() -> Result<AppState, String> {
    Ok(match discord_process() {
        Some((_, true)) => AppState::Ready,
        Some(_) => AppState::Starting,
        None => AppState::Closed,
    })
}

#[cfg(target_os = "macos")]
pub(crate) fn open_discord() -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        .args(["-b", DISCORD_BUNDLE])
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        return Err("Could not open Discord. Check that Discord desktop is installed.".into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub(crate) fn discord_process_ids() -> Result<Vec<u32>, String> {
    use std::{
        io, mem,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    };
    use windows_sys::Win32::{
        Foundation::INVALID_HANDLE_VALUE,
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
    };

    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error().to_string());
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: mem::size_of::<PROCESSENTRY32W>() as u32,
        ..unsafe { mem::zeroed() }
    };
    let mut processes = Vec::new();
    let mut valid = unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) };
    while valid != 0 {
        let name = String::from_utf16_lossy(
            entry
                .szExeFile
                .split(|&character| character == 0)
                .next()
                .unwrap_or_default(),
        );
        if name.eq_ignore_ascii_case("Discord.exe") {
            processes.push(entry.th32ProcessID);
        }
        valid = unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) };
    }
    Ok(processes)
}

#[cfg(target_os = "windows")]
fn discord_state() -> Result<AppState, String> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForInputIdle, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    };

    let processes = discord_process_ids()?;
    for &pid in &processes {
        let process = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            )
        };
        if !process.is_null() {
            let process = unsafe { OwnedHandle::from_raw_handle(process) };
            if unsafe { WaitForInputIdle(process.as_raw_handle(), 0) } == 0 {
                return Ok(AppState::Ready);
            }
        }
    }
    Ok(if processes.is_empty() {
        AppState::Closed
    } else {
        AppState::Starting
    })
}

#[cfg(target_os = "windows")]
pub(crate) fn open_discord() -> Result<(), String> {
    open::that_detached("discord://-/").map_err(|error| format!("Could not open Discord: {error}"))
}
