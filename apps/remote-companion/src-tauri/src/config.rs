use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

const DEFAULT_SETTINGS: &str = include_str!("../../examples/settings.yml");
const DEFAULT_PROFILES: &[(&str, &str)] = &[
    ("gaming", include_str!("../../examples/profiles/gaming.yml")),
    ("work", include_str!("../../examples/profiles/work.yml")),
];
const DEFAULT_PLUGINS: &[(&str, &str)] = &[
    ("cycle.js", include_str!("../../examples/plugins/cycle.js")),
];
// Defaults an earlier release copied into the plugins folder and the bundled
// catalog now replaces. A copy is removed only while it is unchanged, since a
// file there would otherwise keep overriding its bundled successor.
const RETIRED_DEFAULT_PLUGINS: &[(&str, &str)] = &[("steam.js", RETIRED_STEAM_SAMPLE)];
const RETIRED_STEAM_SAMPLE: &str = r#"const games = ['Hades', 'Portal 2', 'Stardew Valley', 'Half-Life 2', 'Celeste']

export default function ({setFace, showPage, showHome}) {
    setFace({layout: 'caption', demo: true})

    function openGames(selected) {
        showPage([
            {label: 'Back', layout: 'caption', icon: '←', press: showHome},
            ...games.map((game) => ({
                label: game,
                layout: 'caption',
                icon: '▶',
                color: '#31445e',
                status: selected === game ? 'Selected' : 'Sample game',
                demo: true,
                press: () => openGames(game),
            })),
        ])
    }

    return {press: () => openGames()}
}
"#;

#[derive(Default)]
pub struct PluginDirectory(Mutex<Option<PathBuf>>);

pub(crate) fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(dir.join("plugins")).map_err(|error| error.to_string())?;
    fs::create_dir_all(dir.join("profiles")).map_err(|error| error.to_string())?;
    Ok(dir)
}

pub fn open(app: &AppHandle, target: &str) -> Result<(), String> {
    let dir = directory(app)?;
    let path = match target {
        "plugins" => app
            .state::<PluginDirectory>()
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .clone()
            .unwrap_or_else(|| dir.join("plugins")),
        "profiles" => dir.join("profiles"),
        _ => dir.join("settings.yml"),
    };
    open::that_detached(path).map_err(|error| error.to_string())
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum ConfigFiles {
    Profiles {
        settings: String,
        profiles: Vec<(String, String)>,
    },
    Legacy {
        legacy: String,
    },
}

#[tauri::command]
pub async fn read_config(app: AppHandle) -> Result<ConfigFiles, String> {
    let dir = directory(&app)?;
    load_config(&dir).map_err(|error| error.to_string())
}

fn load_config(dir: &Path) -> io::Result<ConfigFiles> {
    remove_retired_plugins(&dir.join("plugins"))?;
    let settings = dir.join("settings.yml");
    let old_config = dir.join("config.yml");
    if !settings.exists() {
        if old_config.exists() {
            return Ok(ConfigFiles::Legacy {
                legacy: fs::read_to_string(old_config)?,
            });
        }
        for &(name, source) in DEFAULT_PLUGINS {
            write_new(&dir.join("plugins").join(name), source)?;
        }
        for &(name, yaml) in DEFAULT_PROFILES {
            write_new(&dir.join("profiles").join(format!("{name}.yml")), yaml)?;
        }
        write_new(&settings, DEFAULT_SETTINGS)?;
    }
    let mut profiles = Vec::new();
    for entry in fs::read_dir(dir.join("profiles"))? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) == Some("yml")
            && entry.file_type()?.is_file()
        {
            if let Some(id) = path.file_stem().and_then(|value| value.to_str()) {
                profiles.push((id.to_owned(), fs::read_to_string(&path)?));
            }
        }
    }
    profiles.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(ConfigFiles::Profiles {
        settings: fs::read_to_string(settings)?,
        profiles,
    })
}

#[tauri::command]
pub async fn initialize_profiles(
    app: AppHandle,
    settings: String,
    profiles: Vec<(String, String)>,
) -> Result<(), String> {
    let dir = directory(&app)?;
    if dir.join("settings.yml").exists() {
        return Ok(());
    }
    for (name, yaml) in profiles {
        if !valid_name(&name) {
            return Err("Invalid profile name.".into());
        }
        write_new(&dir.join("profiles").join(format!("{name}.yml")), &yaml)
            .map_err(|error| error.to_string())?;
    }
    write_new(&dir.join("settings.yml"), &settings).map_err(|error| error.to_string())
}

fn remove_retired_plugins(plugins: &Path) -> io::Result<()> {
    for &(name, source) in RETIRED_DEFAULT_PLUGINS {
        let path = plugins.join(name);
        let installed = match fs::read_to_string(&path) {
            Ok(installed) => installed,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        if installed.replace('\r', "") == source {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

fn write_new(path: &Path, contents: &str) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().expect("configuration parent"))?;
    file.write_all(contents.as_bytes())?;
    match file.persist_noclobber(path) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.error),
    }
}

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

#[tauri::command]
pub async fn read_plugins(
    app: AppHandle,
    state: State<'_, PluginDirectory>,
    plugins_dir: Option<String>,
) -> Result<Vec<(String, String)>, String> {
    let config_dir = directory(&app)?;
    let default_dir = config_dir.join("plugins");
    let mut plugins = Vec::new();
    add_plugins(&default_dir, &mut plugins).map_err(|error| error.to_string())?;
    let active_dir = match plugins_dir {
        Some(path) => {
            let path = config_dir.join(path);
            add_plugins(&path, &mut plugins)
                .map_err(|error| format!("{}: {error}", path.display()))?;
            path
        }
        None => default_dir,
    };
    *state.0.lock().map_err(|error| error.to_string())? = Some(active_dir);
    Ok(plugins)
}

fn add_plugins(dir: &Path, plugins: &mut Vec<(String, String)>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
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
    Ok(())
}

#[tauri::command]
pub async fn read_plugin_data(
    app: AppHandle,
    agents: State<'_, crate::agents::AgentSessions>,
    plugin: String,
) -> Result<Vec<Value>, String> {
    if plugin == "ai-agents" {
        return agents.read(&app.path().home_dir().map_err(|error| error.to_string())?);
    }
    if !valid_name(&plugin) {
        return Err("Invalid plugin name.".into());
    }
    let dir = directory(&app)?.join("plugin-data").join(plugin);
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut records = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json")
            || !entry.file_type().is_ok_and(|kind| kind.is_file())
            || !entry
                .metadata()
                .is_ok_and(|metadata| metadata.len() <= 16 * 1024)
        {
            continue;
        }
        if let Ok(bytes) = fs::read(path) {
            if let Ok(value) = serde_json::from_slice(&bytes) {
                records.push(value);
            }
        }
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_launch_seeds_settings_and_profiles() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        fs::create_dir(dir.join("profiles")).unwrap();
        fs::create_dir(dir.join("plugins")).unwrap();

        let ConfigFiles::Profiles { settings, profiles } = load_config(dir).unwrap() else {
            panic!("expected profiles")
        };
        assert!(settings.contains("startup_profile: work"));
        assert_eq!(
            profiles
                .iter()
                .map(|(id, _)| id.as_str())
                .collect::<Vec<_>>(),
            vec!["gaming", "work"]
        );
    }

    #[test]
    fn legacy_config_is_returned_until_new_files_exist() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        fs::create_dir(dir.join("profiles")).unwrap();
        fs::write(dir.join("config.yml"), "layout: work").unwrap();

        let ConfigFiles::Legacy { legacy } = load_config(dir).unwrap() else {
            panic!("expected legacy config")
        };
        assert_eq!(legacy, "layout: work");
        let profile = dir.join("profiles/work.yml");
        write_new(&profile, "tiles: []").unwrap();
        write_new(&profile, "should not overwrite").unwrap();
        write_new(&dir.join("settings.yml"), "startup_profile: work").unwrap();
        let ConfigFiles::Profiles { settings, profiles } = load_config(dir).unwrap() else {
            panic!("expected profiles")
        };
        assert_eq!(settings, "startup_profile: work");
        assert_eq!(profiles, vec![("work".into(), "tiles: []".into())]);
        assert_eq!(fs::read_to_string(dir.join("config.yml")).unwrap(), legacy);
    }

    #[test]
    fn retired_defaults_are_removed_only_while_unchanged() {
        let temp = tempfile::tempdir().unwrap();
        let plugins = temp.path().join("plugins");
        fs::create_dir(&plugins).unwrap();
        let sample = plugins.join("steam.js");
        fs::write(&sample, RETIRED_STEAM_SAMPLE.replace('\n', "\r\n")).unwrap();
        remove_retired_plugins(&plugins).unwrap();
        assert!(!sample.exists());
        fs::write(&sample, "export default () => {}").unwrap();
        remove_retired_plugins(&plugins).unwrap();
        assert!(sample.exists());
    }
}
