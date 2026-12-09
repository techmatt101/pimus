use serde::Serialize;
use std::{fs, io, path::PathBuf};
use tauri::{AppHandle, Manager};

const DEFAULT_CONFIG: &str = include_str!("../../examples/config.yml");
const DEFAULT_PLUGINS: &[(&str, &str)] = &[
    ("cycle.js", include_str!("../../examples/plugins/cycle.js")),
    ("steam.js", include_str!("../../examples/plugins/steam.js")),
];

#[derive(Serialize)]
pub struct Files {
    yaml: String,
    plugins: Vec<(String, String)>,
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    let plugins = dir.join("plugins");
    fs::create_dir_all(&plugins).map_err(|error| error.to_string())?;
    if !dir.join("config.yml").exists() {
        for &(name, source) in DEFAULT_PLUGINS {
            let plugin = plugins.join(name);
            if !plugin.exists() {
                fs::write(plugin, source).map_err(|error| error.to_string())?;
            }
        }
        fs::write(dir.join("config.yml"), DEFAULT_CONFIG).map_err(|error| error.to_string())?;
    }
    Ok(dir)
}

pub fn open(app: &AppHandle, plugins: bool) -> Result<(), String> {
    let dir = directory(app)?;
    let path = dir.join(if plugins { "plugins" } else { "config.yml" });
    open::that_detached(path).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn read_config(app: AppHandle) -> Result<Files, String> {
    let dir = directory(&app)?;
    let read = || -> io::Result<Files> {
        let yaml = fs::read_to_string(dir.join("config.yml"))?;
        let mut plugins = Vec::new();
        for entry in fs::read_dir(dir.join("plugins"))? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|value| value.to_str()) == Some("js")
                && entry.file_type()?.is_file()
            {
                if let Some(name) = path.file_stem().and_then(|value| value.to_str()) {
                    plugins.push((name.to_owned(), fs::read_to_string(&path)?));
                }
            }
        }
        Ok(Files { yaml, plugins })
    };
    read().map_err(|error| error.to_string())
}
