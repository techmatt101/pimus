use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize)]
pub struct ApplicationTarget {
    macos: Option<String>,
    windows: Option<String>,
}

impl ApplicationTarget {
    fn here(&self) -> Option<&str> {
        if cfg!(target_os = "macos") {
            self.macos.as_deref()
        } else {
            self.windows.as_deref()
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct ApplicationInfo {
    name: String,
    icon: Option<String>,
}

#[tauri::command]
pub async fn read_application(
    target: ApplicationTarget,
) -> Result<Option<ApplicationInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(target) = target.here() else {
            return Ok(None);
        };
        platform::info(target)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn open_application(target: ApplicationTarget) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = target.here().ok_or("Set an app for this platform.")?;
        let path = platform::path(target)?.ok_or_else(|| format!("App not installed: {target}"))?;
        open::that_detached(path).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use objc2::{rc::autoreleasepool, AnyThread};
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSWorkspace};
    use objc2_foundation::{
        NSDataBase64EncodingOptions, NSDictionary, NSFileManager, NSPoint, NSRect, NSSize, NSString,
    };
    use std::path::Path;

    pub fn path(target: &str) -> Result<Option<PathBuf>, String> {
        Ok(autoreleasepool(|_| {
            let literal = Path::new(target);
            if literal.is_absolute() {
                return (literal.extension().and_then(|value| value.to_str()) == Some("app")
                    && literal.join("Contents/Info.plist").is_file())
                .then(|| literal.to_owned());
            }
            if target.is_empty()
                || !target
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b".-_".contains(&byte))
            {
                return None;
            }
            let url = NSWorkspace::sharedWorkspace()
                .URLForApplicationWithBundleIdentifier(&NSString::from_str(target))?;
            Some(PathBuf::from(url.path()?.to_string()))
        }))
    }

    pub fn info(target: &str) -> Result<Option<ApplicationInfo>, String> {
        let Some(path) = path(target)? else {
            return Ok(None);
        };
        Ok(autoreleasepool(|_| {
            let path = NSString::from_str(&path.to_string_lossy());
            let name = NSFileManager::defaultManager()
                .displayNameAtPath(&path)
                .to_string();
            let name = name.strip_suffix(".app").unwrap_or(&name).to_owned();
            let image = NSWorkspace::sharedWorkspace().iconForFile(&path);
            let mut rect = NSRect::new(NSPoint::new(0., 0.), NSSize::new(64., 64.));
            // AppKit picks an icon representation for the requested size.
            let icon = unsafe { image.CGImageForProposedRect_context_hints(&mut rect, None, None) }
                .and_then(|image| {
                    let bitmap =
                        NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &image);
                    unsafe {
                        bitmap.representationUsingType_properties(
                            NSBitmapImageFileType::PNG,
                            &NSDictionary::new(),
                        )
                    }
                })
                .map(|png| {
                    png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty())
                        .to_string()
                });
            Some(ApplicationInfo { name, icon })
        }))
    }

    #[test]
    fn resolves_a_system_application_and_its_icon() {
        let app = info("com.apple.calculator").unwrap().unwrap();
        assert!(!app.name.is_empty());
        assert!(app.icon.unwrap().starts_with("iVBORw0KGgo"));
        assert!(info("app.pimus.no-such-app").unwrap().is_none());
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use std::{os::windows::process::CommandExt, path::Path, process::Command};

    fn lookup(target: &str, metadata: bool) -> Result<Option<String>, String> {
        let path = Path::new(target);
        if !path
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|value| value.eq_ignore_ascii_case("exe"))
            || (!path.is_absolute()
                && (path.components().count() != 1 || target.contains(['*', '?', ':', '/', '\\'])))
        {
            return Ok(None);
        }
        let root = std::env::var_os("SystemRoot").ok_or("Windows directory is unavailable.")?;
        let powershell =
            PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        // Pass the tile's target as data; the script never executes it as PowerShell.
        let output = Command::new(powershell)
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                include_str!("applications.ps1"),
            ])
            .env("PIMUS_APPLICATION_TARGET", target)
            .env(
                "PIMUS_APPLICATION_METADATA",
                if metadata { "1" } else { "0" },
            )
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output()
            .map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
        }
        let result = String::from_utf8(output.stdout).map_err(|error| error.to_string())?;
        let result = result.trim();
        Ok((!result.is_empty()).then(|| result.to_owned()))
    }

    pub fn path(target: &str) -> Result<Option<PathBuf>, String> {
        Ok(lookup(target, false)?.map(PathBuf::from))
    }

    pub fn info(target: &str) -> Result<Option<ApplicationInfo>, String> {
        lookup(target, true)?
            .map(|json| serde_json::from_str(&json).map_err(|error| error.to_string()))
            .transpose()
    }
}
