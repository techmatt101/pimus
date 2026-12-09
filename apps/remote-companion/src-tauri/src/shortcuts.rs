use crate::desktop::DesktopApp;
use enigo::{
    Direction::{Click, Press, Release},
    Enigo, Key, Keyboard, NewConError, Settings,
};
use std::sync::Mutex;
use tauri::ipc::Channel;

static KEYBOARD: Mutex<()> = Mutex::new(());

fn parse(shortcut: &str) -> Result<(Vec<Key>, Key), &'static str> {
    let shortcut = shortcut.to_ascii_lowercase();
    let mut parts = shortcut.split('+').map(str::trim);
    let Some(key) = parts.next_back() else {
        return Err("Enter a shortcut such as Ctrl+Alt+Shift+M.");
    };
    let [key] = key.as_bytes() else {
        return Err("End the shortcut with one letter or digit.");
    };
    if !key.is_ascii_alphanumeric() {
        return Err("End the shortcut with one letter or digit.");
    }
    let mut modifiers = Vec::new();
    for part in parts {
        let modifier = match part {
            "ctrl" | "control" => Key::Control,
            "alt" | "option" => Key::Alt,
            "shift" => Key::Shift,
            "cmd" | "command" | "win" => Key::Meta,
            _ => return Err("Use Ctrl, Alt, Shift or Cmd/Win as shortcut modifiers."),
        };
        if modifiers.contains(&modifier) {
            return Err("List each shortcut modifier once.");
        }
        modifiers.push(modifier);
    }
    if modifiers.is_empty() {
        return Err("Add a modifier to the shortcut.");
    }
    Ok((modifiers, Key::Unicode(char::from(*key))))
}

#[tauri::command]
pub async fn press_shortcut(
    shortcut: String,
    app: Option<DesktopApp>,
    opening: Channel<()>,
) -> Result<(), String> {
    let (modifiers, key) = parse(&shortcut)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(app) = app {
            app.ensure_ready(|| {
                let _ = opening.send(());
            })?;
        }
        send(&modifiers, key)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn send(modifiers: &[Key], key: Key) -> Result<(), String> {
    let _guard = KEYBOARD.lock().map_err(|error| error.to_string())?;
    let mut keyboard = Enigo::new(&Settings::default()).map_err(|error| match error {
        NewConError::NoPermission => {
            "Allow Pimus Remote in System Settings → Privacy & Security → Accessibility.".into()
        }
        error => error.to_string(),
    })?;
    for &modifier in modifiers {
        keyboard
            .key(modifier, Press)
            .map_err(|error| error.to_string())?;
    }
    keyboard
        .key(key, Click)
        .map_err(|error| error.to_string())?;
    for &modifier in modifiers.iter().rev() {
        keyboard
            .key(modifier, Release)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_use_a_single_modified_key() {
        assert_eq!(
            parse("Ctrl + Alt + Shift + M").unwrap(),
            (vec![Key::Control, Key::Alt, Key::Shift], Key::Unicode('m'))
        );
        assert!(parse("M").is_err());
        assert!(parse("Ctrl+Ctrl+M").is_err());
        assert!(parse("Ctrl+M+N").is_err());
    }
}
