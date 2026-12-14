use serde_json::{json, Value};
use std::{error::Error, io};

mod library;

fn main() -> Result<(), Box<dyn Error>> {
    let request: Value = serde_json::from_reader(io::stdin().lock())?;
    let Some(steam) = library::steam_dir() else {
        serde_json::to_writer(io::stdout().lock(), &json!({"installed": false}))?;
        return Ok(());
    };
    let response = match request.get("type").and_then(Value::as_str) {
        Some("games") => json!({"installed": true, "games": library::recent_games(&steam)?}),
        Some("cover") => {
            let id = request
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| library::valid_app_id(id))
                .ok_or("A cover request needs a Steam app id.")?;
            json!({"jpeg": library::cover(&steam, id).map(|bytes| library::base64(&bytes))})
        }
        _ => return Err("Unknown Steam helper request.".into()),
    };
    serde_json::to_writer(io::stdout().lock(), &response)?;
    Ok(())
}
