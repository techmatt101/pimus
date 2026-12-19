use serde::Serialize;
use std::ffi::c_void;
use windows::{
    core::{IUnknown, Interface, GUID, HRESULT, PCWSTR, PWSTR},
    Win32::{
        Foundation::PROPERTYKEY,
        Media::Audio::{
            eCommunications, eConsole, eMultimedia, eRender, ERole, IMMDevice, IMMDeviceEnumerator,
            DEVICE_STATE_ACTIVE,
        },
        System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL, STGM_READ},
        UI::Shell::PropertiesSystem::IPropertyStore,
    },
};

const DEVICE_FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
    pid: 14,
};
const INTERFACE_FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x026e516e_b814_414b_83cd_856d6fef4822),
    pid: 2,
};
const FORM_FACTOR: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0x1da5d803_d492_4edd_8c23_e0c0ffee7f0e),
    pid: 0,
};

// Windows has no public API for choosing the default device. Every switcher
// (the Sound control panel included) uses the undocumented IPolicyConfig,
// whose SetDefaultEndpoint has been the 14th vtable entry since Windows 7.
const POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
const IPOLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);
const SET_DEFAULT_ENDPOINT: usize = 13;

#[derive(Serialize)]
pub struct Output {
    id: String,
    name: String,
    device: String,
    kind: &'static str,
    default: bool,
}

pub fn list(enumerator: &IMMDeviceEnumerator) -> windows::core::Result<Vec<Output>> {
    unsafe { outputs(enumerator) }
}

/// Returns None when the device has gone.
pub fn choose(
    enumerator: &IMMDeviceEnumerator,
    id: &str,
) -> windows::core::Result<Option<Vec<Output>>> {
    if !list(enumerator)?.iter().any(|output| output.id == id) {
        return Ok(None);
    }
    unsafe { set_default(id)? };
    list(enumerator).map(Some)
}

unsafe fn outputs(enumerator: &IMMDeviceEnumerator) -> windows::core::Result<Vec<Output>> {
    let default = enumerator
        .GetDefaultAudioEndpoint(eRender, eMultimedia)
        .and_then(|device| device_id(&device))
        .ok();
    let devices = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
    let mut outputs = Vec::new();
    for index in 0..devices.GetCount()? {
        let Ok(device) = devices.Item(index) else {
            continue;
        };
        let Ok(id) = device_id(&device) else { continue };
        let Ok(store) = device.OpenPropertyStore(STGM_READ) else {
            continue;
        };
        let full = text(&store, &DEVICE_FRIENDLY_NAME).unwrap_or_else(|| "Audio output".into());
        let device = text(&store, &INTERFACE_FRIENDLY_NAME).unwrap_or_else(|| full.clone());
        outputs.push(Output {
            default: default.as_deref() == Some(id.as_str()),
            kind: kind(
                store
                    .GetValue(&FORM_FACTOR)
                    .ok()
                    .and_then(|value| u32::try_from(&value).ok()),
            ),
            id,
            name: full,
            device,
        });
    }
    outputs.sort_by_key(|output| output.name.to_lowercase());
    Ok(outputs)
}

fn kind(form_factor: Option<u32>) -> &'static str {
    match form_factor {
        Some(3) => "headphones",
        Some(5 | 6) => "headset",
        Some(9) => "display",
        _ => "speakers",
    }
}

unsafe fn device_id(device: &IMMDevice) -> windows::core::Result<String> {
    let id: PWSTR = device.GetId()?;
    let text = id.to_string();
    CoTaskMemFree(Some(id.as_ptr().cast()));
    Ok(text?)
}

unsafe fn text(store: &IPropertyStore, key: &PROPERTYKEY) -> Option<String> {
    let value = store.GetValue(key).ok()?.to_string();
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

unsafe fn set_default(id: &str) -> windows::core::Result<()> {
    type SetDefaultEndpoint = unsafe extern "system" fn(*mut c_void, PCWSTR, ERole) -> HRESULT;
    let policy: IUnknown = CoCreateInstance(&POLICY_CONFIG, None, CLSCTX_ALL)?;
    let mut raw = std::ptr::null_mut();
    policy.query(&IPOLICY_CONFIG, &mut raw).ok()?;
    let policy = IUnknown::from_raw(raw);
    let vtable = *(raw as *const *const usize);
    let set: SetDefaultEndpoint = std::mem::transmute(*vtable.add(SET_DEFAULT_ENDPOINT));
    let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
    for role in [eConsole, eMultimedia, eCommunications] {
        set(policy.as_raw(), PCWSTR(wide.as_ptr()), role).ok()?;
    }
    Ok(())
}
