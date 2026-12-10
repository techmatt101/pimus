fn account(scope: &str, key: &str) -> Result<String, String> {
    if scope.len() > 64
        || key.len() > 64
        || !crate::config::valid_name(scope)
        || !crate::config::valid_name(key)
        || key.contains('-')
    {
        return Err("Invalid plugin credential name.".into());
    }
    Ok(format!("{scope}-{key}"))
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn entry(account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("app.pimus.remote", account)
        .map_err(|_| "Could not open the desktop credential store.".into())
}

#[tauri::command]
pub async fn read_plugin_secret(scope: String, key: String) -> Result<Option<String>, String> {
    let account = account(&scope, &key)?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return match entry(&account)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the plugin credential.".into()),
    };

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = account;
        Ok(None)
    }
}

#[tauri::command]
pub async fn write_plugin_secret(
    scope: String,
    key: String,
    value: Option<String>,
) -> Result<(), String> {
    let account = account(&scope, &key)?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let credential = entry(&account)?;
        match value {
            Some(value) => credential.set_password(&value),
            None => match credential.delete_credential() {
                Err(keyring::Error::NoEntry) => Ok(()),
                result => result,
            },
        }
        .map_err(|_| "Could not update the plugin credential.".into())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (account, value);
        Err("Plugin credentials require macOS or Windows credential storage.".into())
    }
}

#[test]
fn credentials_are_namespaced_under_the_plugin_scope() {
    assert_eq!(
        account("plugin-name", "login").unwrap(),
        "plugin-name-login"
    );
    assert!(account("plugin", "name-login").is_err());
    assert!(account("../plugin", "login").is_err());
}
