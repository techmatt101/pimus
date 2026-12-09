use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, File, ReadDir},
    io::{self, BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const STALE: Duration = Duration::from_secs(600);
const FINISHED: Duration = Duration::from_secs(90);

#[derive(Default)]
pub struct AgentSessions(Mutex<HashMap<PathBuf, Rollout>>);

impl AgentSessions {
    pub fn read(&self, home: &Path) -> Result<Vec<Value>, String> {
        let root = |var, default| {
            std::env::var_os(var)
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(default))
        };
        let mut sessions = claude_sessions(&root("CLAUDE_CONFIG_DIR", ".claude").join("sessions"));
        let mut codex = self.0.lock().map_err(|error| error.to_string())?;
        sessions.extend(codex_sessions(
            &root("CODEX_HOME", ".codex").join("sessions"),
            &mut codex,
        ));
        Ok(sessions)
    }
}

fn entries(path: &Path) -> impl Iterator<Item = fs::DirEntry> {
    fs::read_dir(path).into_iter().flat_map(ReadDir::flatten)
}

fn claude_sessions(dir: &Path) -> Vec<Value> {
    let mut sessions: Vec<_> = entries(dir)
        .filter_map(|entry| {
            let path = entry.path();
            let pid: u32 = path.file_stem()?.to_str()?.parse().ok()?;
            let metadata = entry.metadata().ok()?;
            if pid == 0
                || path.extension()?.to_str()? != "json"
                || !entry.file_type().ok()?.is_file()
                || metadata.len() > 64 * 1024
                || !process_exists(pid)
            {
                return None;
            }
            let record: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
            if record["pid"].as_u64()? != u64::from(pid) {
                return None;
            }
            let status = match record["status"].as_str() {
                Some("busy") => "working",
                Some("waiting") => "waiting",
                Some("idle" | "shell") => "idle",
                _ => "open",
            };
            let label = record["name"]
                .as_str()
                .filter(|name| !name.is_empty())
                .or_else(|| project_name(&record["cwd"]))
                .map(str::to_owned)
                .unwrap_or_else(|| pid.to_string());
            let started = record["startedAt"].as_u64().unwrap_or(0);
            let updated = record["statusUpdatedAt"]
                .as_u64()
                .unwrap_or_else(|| metadata.modified().map(epoch_ms).unwrap_or(started));
            Some((
                started,
                pid,
                json!({
                    "agent": "Claude", "label": label, "status": status, "updatedAt": updated
                }),
            ))
        })
        .collect();
    sessions.sort_by_key(|(started, pid, _)| (*started, *pid));
    sessions
        .into_iter()
        .map(|(_, _, session)| session)
        .collect()
}

#[cfg(unix)]
fn process_exists(pid: u32) -> bool {
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    // Signal zero checks the PID without delivering a signal.
    (unsafe { libc::kill(pid, 0) == 0 })
        || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(windows)]
fn process_exists(pid: u32) -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED, STILL_ACTIVE},
        System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    };
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED;
        }
        let mut code = 0;
        let alive = GetExitCodeProcess(handle, &mut code) != 0 && code == STILL_ACTIVE as u32;
        CloseHandle(handle);
        alive
    }
}

fn project_name(value: &Value) -> Option<&str> {
    Path::new(value.as_str()?).file_name()?.to_str()
}

#[derive(Default)]
struct Rollout {
    offset: u64,
    label: String,
    marker: Option<Marker>,
}

enum Marker {
    Working,
    Finished,
    Aborted,
}

impl Rollout {
    fn follow(&mut self, path: &Path, size: u64) -> io::Result<()> {
        if self.offset > size {
            *self = Self::default();
        }
        if self.offset == size {
            return Ok(());
        }
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(self.offset))?;
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        while reader.read_until(b'\n', &mut line)? > 0 {
            if line.last() != Some(&b'\n') {
                break;
            }
            self.offset += line.len() as u64;
            self.update(&line);
            line.clear();
        }
        Ok(())
    }

    fn update(&mut self, line: &[u8]) {
        // The envelope and event kind are at the start, ahead of transcript payloads.
        let prefix = String::from_utf8_lossy(&line[..line.len().min(512)]);
        if ![
            "session_meta",
            "task_started",
            "task_complete",
            "turn_aborted",
        ]
        .iter()
        .any(|kind| prefix.contains(kind))
        {
            return;
        }
        let Ok(entry) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        match entry["type"].as_str() {
            Some("session_meta") => {
                self.label = project_name(&entry["payload"]["cwd"])
                    .unwrap_or("Codex")
                    .to_owned();
            }
            Some("event_msg") => {
                let marker = match entry["payload"]["type"].as_str() {
                    Some("task_started") => Marker::Working,
                    Some("task_complete") => Marker::Finished,
                    Some("turn_aborted") => Marker::Aborted,
                    _ => return,
                };
                self.marker = Some(marker);
            }
            _ => {}
        }
    }

    fn status(&self, age: Duration) -> Option<&'static str> {
        match self.marker {
            Some(Marker::Working) if age <= STALE => Some("working"),
            Some(Marker::Finished) if age <= FINISHED => Some("finished"),
            _ => None,
        }
    }
}

fn codex_sessions(root: &Path, tracked: &mut HashMap<PathBuf, Rollout>) -> Vec<Value> {
    let mut days = vec![root.to_owned()];
    for digits in [4, 2, 2] {
        days = days
            .iter()
            .flat_map(|dir| entries(dir))
            .filter_map(|entry| {
                let name = entry.file_name();
                let name = name.to_str()?;
                (name.len() == digits
                    && name.bytes().all(|b| b.is_ascii_digit())
                    && entry.file_type().ok()?.is_dir())
                .then(|| entry.path())
            })
            .collect();
        days.sort_unstable_by(|a, b| b.cmp(a));
        days.truncate(3);
    }

    let now = SystemTime::now();
    let mut files: Vec<_> = days
        .iter()
        .flat_map(|dir| entries(dir))
        .filter_map(|entry| {
            let name = entry.file_name();
            let name = name.to_str()?;
            let metadata = entry.metadata().ok()?;
            let modified = metadata.modified().ok()?;
            let age = now.duration_since(modified).unwrap_or_default();
            (name.starts_with("rollout-")
                && name.ends_with(".jsonl")
                && metadata.is_file()
                && age <= STALE)
                .then(|| (entry.path(), metadata.len(), age, epoch_ms(modified)))
        })
        .collect();
    files.sort_unstable_by(|a, b| a.0.cmp(&b.0));

    tracked.retain(|path, _| files.binary_search_by(|file| file.0.cmp(path)).is_ok());
    files
        .into_iter()
        .filter_map(|(path, size, age, updated)| {
            let rollout = tracked.entry(path.clone()).or_default();
            rollout.follow(&path, size).ok()?;
            let status = rollout.status(age)?;
            let label = if rollout.label.is_empty() {
                "Codex"
            } else {
                &rollout.label
            };
            Some(json!({"agent": "Codex", "label": label, "status": status, "updatedAt": updated}))
        })
        .collect()
}

fn epoch_ms(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_reads_states_for_running_processes_and_ignores_other_files() {
        let temp = tempfile::tempdir().unwrap();
        let pid = std::process::id();
        fs::write(
            temp.path().join(format!("{pid}.json")),
            json!({
                "pid": pid, "cwd": "/demo/project", "status": "waiting", "startedAt": 1, "statusUpdatedAt": 2
            })
            .to_string(),
        )
        .unwrap();
        fs::write(temp.path().join(format!("{pid}.key")), "ignored").unwrap();
        fs::write(temp.path().join("0.json"), json!({"pid": 0}).to_string()).unwrap();
        assert_eq!(
            claude_sessions(temp.path()),
            vec![json!({
                "agent": "Claude", "label": "project", "status": "waiting", "updatedAt": 2
            })]
        );
    }

    #[test]
    fn codex_reads_only_complete_turn_events_and_follows_appended_lines() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("rollout-test.jsonl");
        let first = concat!(
            "{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"/demo/project\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\"}}\n",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\"}}"
        );
        fs::write(&path, first).unwrap();
        let mut rollout = Rollout::default();
        rollout.follow(&path, first.len() as u64).unwrap();
        assert_eq!(rollout.label, "project");
        assert_eq!(rollout.status(Duration::ZERO), Some("working"));
        fs::write(&path, format!("{first}\n")).unwrap();
        rollout.follow(&path, first.len() as u64 + 1).unwrap();
        assert_eq!(rollout.status(Duration::ZERO), Some("finished"));
        assert_eq!(rollout.status(FINISHED + Duration::from_secs(1)), None);
    }
}
