use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    fs, io,
    path::{Path, PathBuf},
};

const MAX_GAMES: usize = 6;
const MAX_COVER_BYTES: u64 = 160 * 1024;
const COVER_FILES: &[&str] = &[
    "library_600x900.jpg",
    "library_capsule.jpg",
    "library_header.jpg",
    "header.jpg",
];
const LAST_PLAYED_LIMIT: u64 = 8_640_000_000_000;

pub fn steam_dir() -> Option<PathBuf> {
    candidates()
        .into_iter()
        .find(|dir| dir.join("steamapps").is_dir())
}

#[cfg(windows)]
fn candidates() -> Vec<PathBuf> {
    use std::os::windows::process::CommandExt;
    let registry = std::process::Command::new("reg.exe")
        .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamPath"])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .and_then(|text| {
            text.lines().find_map(|line| {
                let (_, value) = line.split_once("REG_SZ")?;
                Some(PathBuf::from(value.trim()))
            })
        });
    registry
        .into_iter()
        .chain(
            ["ProgramFiles(x86)", "ProgramFiles"]
                .into_iter()
                .filter_map(std::env::var_os)
                .map(|dir| PathBuf::from(dir).join("Steam")),
        )
        .collect()
}

#[cfg(target_os = "macos")]
fn candidates() -> Vec<PathBuf> {
    std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Library/Application Support/Steam"))
        .into_iter()
        .collect()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn candidates() -> Vec<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .map(|home| vec![home.join(".steam/steam"), home.join(".local/share/Steam")])
        .unwrap_or_default()
}

pub fn valid_app_id(id: &str) -> bool {
    !id.starts_with('0') && id.len() <= 10 && id.parse::<u32>().is_ok_and(|value| value > 0)
}

pub fn recent_games(steam: &Path) -> io::Result<Vec<Value>> {
    let index = read_vdf(&steam.join("steamapps").join("libraryfolders.vdf"))?;
    let index = match index.get("libraryfolders") {
        Some(found) => Some(found.clone()),
        None => read_vdf(&steam.join("config").join("libraryfolders.vdf"))?
            .get("libraryfolders")
            .cloned(),
    };
    let mut roots = vec![steam.to_path_buf()];
    if let Some(Vdf::Section(libraries)) = index {
        for (key, library) in libraries {
            if !key.bytes().all(|byte| byte.is_ascii_digit()) {
                continue;
            }
            let path = match &library {
                Vdf::Text(path) => Some(path.as_str()),
                Vdf::Section(fields) => fields.get("path").and_then(Vdf::text),
            };
            if let Some(path) = path.filter(|path| !path.is_empty()) {
                let path = PathBuf::from(path);
                if !roots.contains(&path) {
                    roots.push(path);
                }
            }
        }
    }

    let mut games: HashMap<String, (String, u64)> = HashMap::new();
    for root in roots {
        let entries = match fs::read_dir(root.join("steamapps")) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let Some(id) = file_name
                .to_str()
                .and_then(|name| name.strip_prefix("appmanifest_"))
                .and_then(|name| name.strip_suffix(".acf"))
                .filter(|id| valid_app_id(id))
            else {
                continue;
            };
            if !entry.file_type().is_ok_and(|kind| kind.is_file()) {
                continue;
            }
            let manifest = read_vdf(&entry.path())?;
            let Some(Vdf::Section(app)) = manifest.get("appstate") else {
                continue;
            };
            let field = |key: &str| app.get(key).and_then(Vdf::text);
            let name = field("name").map(str::trim).unwrap_or_default();
            let last_played = field("lastplayed").and_then(|value| value.parse::<u64>().ok());
            let installed = field("stateflags")
                .and_then(|value| value.parse::<u64>().ok())
                .is_some_and(|flags| flags & 4 != 0);
            // Steam may leave a manifest behind for an uninstalled app.
            let Some(last_played) = last_played.filter(|&played| played > 0 && played <= LAST_PLAYED_LIMIT)
            else {
                continue;
            };
            if field("appid") != Some(id) || name.is_empty() || !installed {
                continue;
            }
            if games.get(id).map_or(true, |&(_, known)| last_played > known) {
                games.insert(id.to_owned(), (name.chars().take(100).collect(), last_played));
            }
        }
    }
    let mut games: Vec<_> = games.into_iter().collect();
    games.sort_by(|a, b| b.1 .1.cmp(&a.1 .1).then_with(|| a.0.cmp(&b.0)));
    Ok(games
        .into_iter()
        .take(MAX_GAMES)
        .map(|(id, (name, last_played))| json!({"id": id, "name": name, "lastPlayed": last_played}))
        .collect())
}

// The renderer crops a cover to the key itself, so Steam's cached file is sent
// as it is. Newer clients keep each game's art in a hashed subfolder.
pub fn cover(steam: &Path, id: &str) -> Option<Vec<u8>> {
    let cache = steam.join("appcache").join("librarycache");
    let game = cache.join(id);
    let mut folders = vec![game.clone()];
    if let Ok(entries) = fs::read_dir(&game) {
        folders.extend(
            entries
                .flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.path()),
        );
    }
    COVER_FILES.iter().find_map(|name| {
        folders
            .iter()
            .map(|folder| folder.join(name))
            .chain([cache.join(format!("{id}_{name}"))])
            .find_map(|path| {
                let size = fs::metadata(&path).ok().filter(|meta| meta.is_file())?.len();
                if size > MAX_COVER_BYTES {
                    return None;
                }
                fs::read(path).ok().filter(|bytes| bytes.starts_with(&[0xff, 0xd8]))
            })
    })
}

pub fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let value = chunk.iter().enumerate().fold(0u32, |value, (index, &byte)| {
            value | u32::from(byte) << (16 - 8 * index)
        });
        for index in 0..4 {
            if index <= chunk.len() {
                text.push(char::from(ALPHABET[(value >> (18 - 6 * index) & 63) as usize]));
            } else {
                text.push('=');
            }
        }
    }
    text
}

#[derive(Clone, Debug)]
enum Vdf {
    Text(String),
    Section(BTreeMap<String, Vdf>),
}

impl Vdf {
    fn text(&self) -> Option<&str> {
        match self {
            Vdf::Text(text) => Some(text),
            Vdf::Section(_) => None,
        }
    }
}

// Steam writes the manifests and library index as quoted Valve KeyValues.
fn read_vdf(path: &Path) -> io::Result<BTreeMap<String, Vdf>> {
    match fs::read(path) {
        Ok(bytes) => Ok(parse_vdf(&String::from_utf8_lossy(&bytes))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(error) => Err(error),
    }
}

fn parse_vdf(source: &str) -> BTreeMap<String, Vdf> {
    let mut stack: Vec<(String, BTreeMap<String, Vdf>)> = vec![(String::new(), BTreeMap::new())];
    let mut key: Option<String> = None;
    let mut chars = source.chars().peekable();
    while let Some(char) = chars.next() {
        match char {
            '/' if chars.peek() == Some(&'/') => {
                for next in chars.by_ref() {
                    if next == '\n' {
                        break;
                    }
                }
            }
            '{' => {
                if let Some(name) = key.take() {
                    stack.push((name, BTreeMap::new()));
                }
            }
            '}' => {
                key = None;
                if stack.len() > 1 {
                    if let Some((name, section)) = stack.pop() {
                        if let Some((_, parent)) = stack.last_mut() {
                            parent.insert(name, Vdf::Section(section));
                        }
                    }
                }
            }
            '"' => {
                let mut value = String::new();
                while let Some(next) = chars.next() {
                    match next {
                        '"' => break,
                        '\\' if matches!(chars.peek(), Some('"' | '\\')) => {
                            value.extend(chars.next());
                        }
                        _ => value.push(next),
                    }
                }
                match key.take() {
                    None => key = Some(value.to_lowercase()),
                    Some(name) => {
                        if let Some((_, section)) = stack.last_mut() {
                            section.insert(name, Vdf::Text(value));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    while stack.len() > 1 {
        if let Some((name, section)) = stack.pop() {
            if let Some((_, parent)) = stack.last_mut() {
                parent.insert(name, Vdf::Section(section));
            }
        }
    }
    stack.pop().map(|(_, root)| root).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("pimus-steam-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn quoted(path: &Path) -> String {
        serde_json::to_string(&path.to_string_lossy()).unwrap()
    }

    #[test]
    fn sorts_played_games_from_installed_libraries_and_ignores_stale_manifests() {
        let root = TempDir::new("library");
        let steam = root.0.join("Steam");
        let extra = root.0.join("Extra Steam");
        fs::create_dir_all(steam.join("steamapps")).unwrap();
        fs::create_dir_all(extra.join("steamapps")).unwrap();
        fs::write(
            steam.join("steamapps/libraryfolders.vdf"),
            format!(
                "\"libraryfolders\" {{\n// comment\n\"0\" {{ \"path\" {} }}\n\"1\" {{ \"path\" {} }}\n\"2\" {{ \"path\" {} }}\n}}",
                quoted(&steam),
                quoted(&extra),
                quoted(&root.0.join("unmounted")),
            ),
        )
        .unwrap();
        let manifest = |library: &Path, id: &str, name: &str, played: u64, flags: u64| {
            fs::write(
                library.join(format!("steamapps/appmanifest_{id}.acf")),
                format!(
                    "\"AppState\" {{ \"appid\" \"{id}\" \"name\" {} \"LastPlayed\" \"{played}\" \"StateFlags\" \"{flags}\" }}",
                    serde_json::to_string(name).unwrap(),
                ),
            )
            .unwrap();
        };
        manifest(&steam, "10", "First game", 100, 4);
        manifest(&extra, "10", "First game", 200, 6);
        manifest(&steam, "20", "Game with \"quotes\"", 300, 4);
        manifest(&steam, "30", "Never played", 0, 4);
        manifest(&extra, "40", "Uninstalled", 400, 1);
        assert_eq!(
            recent_games(&steam).unwrap(),
            vec![
                json!({"id": "20", "name": "Game with \"quotes\"", "lastPlayed": 300}),
                json!({"id": "10", "name": "First game", "lastPlayed": 200}),
            ]
        );
    }

    #[test]
    fn reads_artwork_from_a_hashed_library_cache_folder() {
        let root = TempDir::new("art");
        let folder = root.0.join("appcache/librarycache/42/hash");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("library_600x900.jpg"), [0xff, 0xd8, 0xff, 0xe0]).unwrap();
        assert_eq!(cover(&root.0, "42"), Some(vec![0xff, 0xd8, 0xff, 0xe0]));
        assert_eq!(cover(&root.0, "43"), None);
    }

    #[test]
    fn accepts_only_steam_app_ids() {
        assert!(valid_app_id("427520"));
        assert!(!valid_app_id("0"));
        assert!(!valid_app_id("0427520"));
        assert!(!valid_app_id("4294967296"));
        assert!(!valid_app_id("../42"));
    }

    #[test]
    fn encodes_base64_with_padding() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(&[0xff, 0xd8, 0xff]), "/9j/");
    }
}
