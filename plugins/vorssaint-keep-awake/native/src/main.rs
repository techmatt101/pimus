use serde_json::{json, Value};
use std::{error::Error, io, process::Command};

const PROCESS: &str = "Vorssaint";
const DOMAIN: &str = "com.vorssaint.utils";
const SESSION_END: &str = "keepAwakeSessionEnd";
// Core Foundation dates count seconds from 2001-01-01; Unix time from 1970-01-01.
const CF_EPOCH_UNIX_SECONDS: f64 = 978_307_200.0;

fn main() -> Result<(), Box<dyn Error>> {
    let request: Value = serde_json::from_reader(io::stdin().lock())?;
    if request.get("type").and_then(Value::as_str) != Some("status") {
        return Err("Unknown Keep Awake helper request.".into());
    }
    serde_json::to_writer(io::stdout().lock(), &status()?)?;
    Ok(())
}

fn status() -> Result<Value, Box<dyn Error>> {
    if !running()? {
        return Ok(json!({"running": false, "active": false, "endsAt": null}));
    }
    let active = holds_awake_assertion(&run("/usr/bin/pmset", &["-g", "assertions"])?);
    let ends_at = if active {
        run("/usr/bin/defaults", &["read", DOMAIN, SESSION_END])
            .ok()
            .and_then(|session| session_end(&session))
    } else {
        None
    };
    Ok(json!({"running": true, "active": active, "endsAt": ends_at}))
}

fn running() -> Result<bool, Box<dyn Error>> {
    let status = Command::new("/usr/bin/pgrep")
        .args(["-x", PROCESS])
        .output()?
        .status;
    match status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(format!("pgrep returned {status}.").into()),
    }
}

fn run(program: &str, args: &[&str]) -> Result<String, Box<dyn Error>> {
    let output = Command::new(program).args(args).output()?;
    if !output.status.success() {
        return Err(format!("{program} returned {}.", output.status).into());
    }
    Ok(String::from_utf8(output.stdout)?)
}

// Vorssaint names its assertions in the Mac's language, so they are matched by
// owner and type: "pid 123(Vorssaint): [0x…] 00:01:17 PreventUserIdleSystemSleep named: …".
fn holds_awake_assertion(assertions: &str) -> bool {
    let owner = format!("({PROCESS}):");
    assertions.lines().any(|line| {
        let line = line.trim_start();
        line.starts_with("pid ")
            && line.contains(&owner)
            && line.split_whitespace().any(|word| {
                matches!(
                    word,
                    "PreventUserIdleSystemSleep"
                        | "PreventSystemSleep"
                        | "PreventUserIdleDisplaySleep"
                )
            })
    })
}

// `defaults read` prints the session as `{ end = "818716645.385262"; minutes = 60; }`.
fn session_end(session: &str) -> Option<u64> {
    let end = session
        .lines()
        .find_map(|line| line.trim().strip_prefix("end = "))?;
    let seconds: f64 = end.trim_end_matches(';').trim_matches('"').parse().ok()?;
    let unix_ms = (seconds + CF_EPOCH_UNIX_SECONDS) * 1000.0;
    (unix_ms.is_finite() && unix_ms > 0.0).then_some(unix_ms as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ASSERTIONS: &str = "Listed by owning process:
   pid 69132(Vorssaint): [0x00054f6d00018da6] 00:01:17 PreventUserIdleSystemSleep named: \"Vorssaint: keep the Mac awake\"
   pid 357(powerd): [0x00053c7700018bcb] 01:22:11 PreventUserIdleSystemSleep named: \"Powerd - Prevent sleep while display is on\"
";

    #[test]
    fn only_a_vorssaint_sleep_assertion_counts_as_awake() {
        assert!(holds_awake_assertion(ASSERTIONS));
        assert!(!holds_awake_assertion(
            &ASSERTIONS.replace("Vorssaint)", "Other)")
        ));
        assert!(!holds_awake_assertion(
            "   pid 1(Vorssaint): [0x1] 00:00:01 BackgroundTask named: \"x\""
        ));
    }

    #[test]
    fn reads_the_session_end_as_unix_milliseconds() {
        let session = "{\n    end = \"818716645.385262\";\n    minutes = 60;\n}\n";
        assert_eq!(session_end(session), Some(1_797_023_845_385));
        assert_eq!(session_end("{\n    minutes = 60;\n}\n"), None);
    }
}
