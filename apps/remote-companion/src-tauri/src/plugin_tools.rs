use crate::config::{directory, valid_name};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Seek},
    path::Path,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const TOOL_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REQUEST: usize = 16 * 1024;
const MAX_RESPONSE: usize = 256 * 1024;

#[tauri::command]
pub async fn run_plugin_tool(
    app: AppHandle,
    plugins_dir: Option<String>,
    plugin: String,
    input: Value,
) -> Result<Option<Value>, String> {
    if !valid_name(&plugin) {
        return Err("Invalid plugin name.".into());
    }
    let config_dir = directory(&app)?;
    // Plugins in the companion's own catalog have no file on disk, so their
    // helpers ship inside the app.
    let bundled_dir = app.path().resource_dir().ok().map(|dir| dir.join("plugins"));
    let request = serde_json::to_vec(&input).map_err(|error| error.to_string())?;
    if request.len() > MAX_REQUEST {
        return Err("Plugin tool request is too large.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = config_dir.join("plugins");
        let custom_dir = plugins_dir.map(|dir| config_dir.join(dir));
        let source = format!("{plugin}.js");
        let name = format!("{plugin}-tool{}", std::env::consts::EXE_SUFFIX);
        let beside_plugin = custom_dir
            .iter()
            .chain([&default_dir])
            .find(|dir| {
                fs::symlink_metadata(dir.join(&source)).is_ok_and(|metadata| metadata.is_file())
            })
            .map(|dir| dir.join(&name));
        let Some(helper) = beside_plugin
            .into_iter()
            .chain(bundled_dir.map(|dir| dir.join(&name)))
            .find(|helper| helper.is_file())
        else {
            return Ok(None);
        };
        let helper = helper.canonicalize().map_err(|error| error.to_string())?;
        run(&helper, &request)
            .map(Some)
            .map_err(|error| format!("{plugin}: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn run(helper: &Path, request: &[u8]) -> Result<Value, Box<dyn std::error::Error>> {
    use std::io::Write;

    let mut input = tempfile::tempfile()?;
    input.write_all(request)?;
    input.rewind()?;
    let mut output = tempfile::tempfile()?;
    let mut command = Command::new(helper);
    command
        .stdin(Stdio::from(input))
        .stdout(Stdio::from(output.try_clone()?))
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn()?;
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() < TOOL_TIMEOUT => thread::sleep(Duration::from_millis(10)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                result?;
                return Err("Plugin tool timed out.".into());
            }
        }
    };
    if !status.success() {
        return Err(format!("Plugin tool returned {status}.").into());
    }
    output.rewind()?;
    let mut response = Vec::new();
    output
        .take((MAX_RESPONSE + 1) as u64)
        .read_to_end(&mut response)?;
    if response.len() > MAX_RESPONSE {
        return Err("Plugin tool response is too large.".into());
    }
    Ok(serde_json::from_slice(&response)?)
}

#[cfg(all(test, unix))]
#[test]
fn exchanges_one_json_message_over_stdio() {
    let input = serde_json::json!({"value": ["hello", 42]});
    assert_eq!(
        run(Path::new("/bin/cat"), &serde_json::to_vec(&input).unwrap()).unwrap(),
        input
    );
}
