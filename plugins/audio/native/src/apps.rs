use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::Path,
    ptr,
};
use windows::{
    core::{Interface, PWSTR},
    Win32::{
        Foundation::{HANDLE, S_OK},
        Media::Audio::{
            eRender, AudioSessionStateActive, AudioSessionStateExpired, IAudioSessionControl,
            IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator,
            ISimpleAudioVolume, DEVICE_STATE_ACTIVE,
        },
        System::{
            Com::{CoTaskMemFree, CLSCTX_INPROC_SERVER},
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    },
};

#[derive(Deserialize)]
#[serde(untagged)]
pub enum Adjustment {
    Volume {
        delta: i32,
    },
    Mute {
        #[serde(rename = "toggleMute")]
        toggle_mute: bool,
    },
}

#[derive(Serialize)]
pub struct App {
    id: String,
    name: String,
    volume: u8,
    muted: bool,
    active: bool,
}

struct Session {
    name: String,
    active: bool,
    mixer: ISimpleAudioVolume,
}

pub fn list(enumerator: &IMMDeviceEnumerator) -> windows::core::Result<Vec<App>> {
    let mut states: Vec<_> = unsafe { audio_apps(enumerator)? }
        .into_iter()
        .filter_map(|(id, sessions)| unsafe { summarize(id, &sessions) })
        .collect();
    states.sort_by_key(|app| (!app.active, app.name.to_lowercase()));
    Ok(states)
}

/// Returns None when the app no longer has an audio session.
pub fn change(
    enumerator: &IMMDeviceEnumerator,
    id: String,
    adjustment: &Adjustment,
) -> Result<Option<App>, Box<dyn std::error::Error>> {
    let Some(sessions) = unsafe { audio_apps(enumerator)? }.remove(&id) else {
        return Ok(None);
    };
    let Some(state) = (unsafe { summarize(id, &sessions) }) else {
        return Ok(None);
    };
    let mut updated = false;
    for session in &sessions {
        updated |= unsafe { apply(&session.mixer, adjustment, !state.muted) }.is_ok();
    }
    if !updated {
        return Err("Could not change the application's audio sessions.".into());
    }
    Ok(unsafe { summarize(state.id, &sessions) })
}

unsafe fn audio_apps(
    enumerator: &IMMDeviceEnumerator,
) -> windows::core::Result<BTreeMap<String, Vec<Session>>> {
    let devices = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
    let mut apps = BTreeMap::<String, Vec<Session>>::new();
    let mut images = HashMap::new();
    for index in 0..devices.GetCount()? {
        let Ok(sessions) = devices
            .Item(index)
            .and_then(|device| endpoint_sessions(&device))
        else {
            continue;
        };
        for control in sessions {
            if let Ok(Some((id, session))) = read_session(control, &mut images) {
                apps.entry(id).or_default().push(session);
            }
        }
    }
    Ok(apps)
}

unsafe fn endpoint_sessions(
    device: &IMMDevice,
) -> windows::core::Result<Vec<IAudioSessionControl>> {
    let manager: IAudioSessionManager2 = device.Activate(CLSCTX_INPROC_SERVER, None)?;
    let sessions = manager.GetSessionEnumerator()?;
    Ok((0..sessions.GetCount()?)
        .filter_map(|index| sessions.GetSession(index).ok())
        .collect())
}

unsafe fn read_session(
    control: IAudioSessionControl,
    images: &mut HashMap<u32, Option<String>>,
) -> windows::core::Result<Option<(String, Session)>> {
    let state = control.GetState()?;
    let details: IAudioSessionControl2 = control.cast()?;
    if state == AudioSessionStateExpired || details.IsSystemSoundsSession() == S_OK {
        return Ok(None);
    }
    let pid = details.GetProcessId()?;
    let image = images.entry(pid).or_insert_with(|| process_image(pid));
    let display_name = control
        .GetDisplayName()
        .ok()
        .and_then(|value| session_string(value).filter(|name| !name.starts_with('@')));
    let (id, name) = if let Some(path) = image {
        let name = display_name.or_else(|| {
            Path::new(path)
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
        });
        (format!("app:{}", path.to_lowercase()), name)
    } else {
        let Some(instance) = session_string(details.GetSessionInstanceIdentifier()?) else {
            return Ok(None);
        };
        (format!("session:{instance}"), display_name)
    };
    Ok(Some((
        id,
        Session {
            name: name.unwrap_or_else(|| format!("App {pid}")),
            active: state == AudioSessionStateActive,
            mixer: control.cast()?,
        },
    )))
}

unsafe fn process_image(pid: u32) -> Option<String> {
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let process = OwnedHandle::from_raw_handle(process.0);
    let mut path = [0; 1024];
    let mut length = path.len() as u32;
    QueryFullProcessImageNameW(
        HANDLE(process.as_raw_handle()),
        PROCESS_NAME_WIN32,
        PWSTR(path.as_mut_ptr()),
        &mut length,
    )
    .ok()?;
    Some(String::from_utf16_lossy(&path[..length as usize]))
}

unsafe fn session_string(value: PWSTR) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let text = value.to_string();
    CoTaskMemFree(Some(value.as_ptr().cast()));
    text.ok().filter(|text| !text.trim().is_empty())
}

unsafe fn summarize(id: String, sessions: &[Session]) -> Option<App> {
    let readings: Vec<_> = sessions
        .iter()
        .filter_map(|session| {
            let volume = session.mixer.GetMasterVolume().ok()?;
            let muted = session.mixer.GetMute().ok()?.as_bool();
            Some((session, volume, muted))
        })
        .collect();
    let (session, volume, _) = readings.iter().max_by_key(|(session, volume, muted)| {
        (session.active, !muted, (volume * 100.0).round() as u8)
    })?;
    Some(App {
        id,
        name: session.name.clone(),
        volume: (volume * 100.0).round() as u8,
        muted: readings.iter().all(|(_, _, muted)| *muted),
        active: session.active,
    })
}

unsafe fn apply(
    mixer: &ISimpleAudioVolume,
    adjustment: &Adjustment,
    mute: bool,
) -> windows::core::Result<()> {
    match adjustment {
        Adjustment::Volume { delta } => {
            let volume = mixer.GetMasterVolume()?;
            let delta = (*delta).clamp(-100, 100) as f32 / 100.0;
            mixer.SetMasterVolume((volume + delta).clamp(0.0, 1.0), ptr::null())
        }
        Adjustment::Mute { toggle_mute } if *toggle_mute => mixer.SetMute(mute, ptr::null()),
        Adjustment::Mute { .. } => Ok(()),
    }
}
