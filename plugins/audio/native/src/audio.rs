use crate::{
    apps::{self, Adjustment},
    outputs,
};
use serde::Deserialize;
use serde_json::{json, Value};
use windows::Win32::{
    Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator},
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    },
};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Request {
    Read,
    Output {
        id: String,
    },
    App {
        id: String,
        #[serde(flatten)]
        adjustment: Adjustment,
    },
}

struct Com;

impl Com {
    fn initialize() -> windows::core::Result<Self> {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok()?;
        Ok(Self)
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

pub fn handle(request: Request) -> Result<Value, Box<dyn std::error::Error>> {
    let _com = Com::initialize()?;
    let enumerator: IMMDeviceEnumerator =
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_INPROC_SERVER)? };
    match request {
        Request::Read => Ok(json!({
            "outputs": outputs::list(&enumerator)?,
            "apps": apps::list(&enumerator)?,
        })),
        Request::Output { id } => Ok(json!(outputs::choose(&enumerator, &id)?)),
        Request::App { id, adjustment } => Ok(json!(apps::change(&enumerator, id, &adjustment)?)),
    }
}
