use crate::desktop::{discord_process_ids, open_discord, DesktopApp};
use serde::Serialize;
use std::{sync::Mutex, thread::sleep, time::Duration};
use tauri::ipc::Channel;

static TOGGLE: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceState {
    Closed,
    Unavailable,
    Permission,
    Muted,
    Unmuted,
}

#[tauri::command]
pub async fn discord_voice_state() -> Result<VoiceState, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let processes = discord_process_ids()?;
        if processes.is_empty() {
            return Ok(VoiceState::Closed);
        }
        if !platform::can_access(false) {
            return Ok(VoiceState::Permission);
        }
        Ok(match platform::mute_control(&processes, false)? {
            Some(true) => VoiceState::Muted,
            Some(false) => VoiceState::Unmuted,
            None => VoiceState::Unavailable,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn toggle_discord_voice(opening: Channel<()>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = TOGGLE.lock().map_err(|error| error.to_string())?;
        DesktopApp::Discord.ensure_ready(|| {
            let _ = opening.send(());
        })?;
        if !platform::can_access(true) {
            return Err(
                "Allow Pimus Remote in System Settings → Privacy & Security → Accessibility."
                    .into(),
            );
        }
        if platform::mute_control(&discord_process_ids()?, true)?.is_some() {
            return Ok(());
        }
        // Discord can be running in the tray with its main window closed.
        open_discord()?;
        for _ in 0..12 {
            sleep(Duration::from_millis(250));
            if platform::mute_control(&discord_process_ids()?, true)?.is_some() {
                return Ok(());
            }
        }
        Err("Open Discord’s main view to use the mute tile.".into())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
mod platform {
    use accessibility_sys::{
        kAXErrorSuccess, kAXTrustedCheckOptionPrompt, AXIsProcessTrusted,
        AXIsProcessTrustedWithOptions, AXUIElementCopyAttributeValue, AXUIElementCreateApplication,
        AXUIElementGetTypeID, AXUIElementPerformAction, AXUIElementRef,
        AXUIElementSetAttributeValue, AXUIElementSetMessagingTimeout,
    };
    use core_foundation::{
        array::CFArray,
        base::{CFType, TCFType},
        boolean::CFBoolean,
        dictionary::CFDictionary,
        number::CFNumber,
        string::CFString,
    };
    use std::{
        collections::VecDeque,
        ptr,
        sync::atomic::{AtomicU32, Ordering},
        time::{Duration, Instant},
    };

    static ACCESSIBLE_DISCORD: AtomicU32 = AtomicU32::new(0);

    pub fn can_access(prompt: bool) -> bool {
        if !prompt {
            return unsafe { AXIsProcessTrusted() };
        }
        let key = unsafe { CFString::wrap_under_get_rule(kAXTrustedCheckOptionPrompt) };
        let options = CFDictionary::from_CFType_pairs(&[(key, CFBoolean::true_value())]);
        unsafe { AXIsProcessTrustedWithOptions(options.as_concrete_TypeRef()) }
    }

    struct Element(CFType);

    impl Element {
        fn raw(&self) -> AXUIElementRef {
            self.0.as_CFTypeRef() as AXUIElementRef
        }

        fn attribute(&self, name: &str) -> Option<CFType> {
            let key = CFString::new(name);
            let mut value = ptr::null();
            let result = unsafe {
                AXUIElementCopyAttributeValue(self.raw(), key.as_concrete_TypeRef(), &mut value)
            };
            (result == kAXErrorSuccess && !value.is_null())
                .then(|| unsafe { CFType::wrap_under_create_rule(value) })
        }

        fn elements(&self, name: &str) -> Vec<Element> {
            let Some(array) = self
                .attribute(name)
                .and_then(|value| value.downcast_into::<CFArray>())
            else {
                return Vec::new();
            };
            array
                .iter()
                .filter_map(|value| {
                    let value = unsafe { CFType::wrap_under_get_rule(*value) };
                    (value.type_of() == unsafe { AXUIElementGetTypeID() }).then_some(Element(value))
                })
                .collect()
        }

        fn named(&self, matches: impl Fn(&str) -> bool) -> bool {
            ["AXDescription", "AXTitle"].into_iter().any(|key| {
                self.attribute(key)
                    .and_then(|value| value.downcast_into::<CFString>())
                    .is_some_and(|value| matches(&value.to_string()))
            })
        }

        fn switch_value(&self) -> Option<bool> {
            let value = self.attribute("AXValue")?;
            if let Some(value) = value.downcast::<CFNumber>() {
                return value.to_i32().and_then(|number| match number {
                    0 => Some(false),
                    1 => Some(true),
                    _ => None,
                });
            }
            value.downcast_into::<CFBoolean>().map(bool::from)
        }

        fn press(&self) -> Result<(), String> {
            let action = CFString::new("AXPress");
            let result =
                unsafe { AXUIElementPerformAction(self.raw(), action.as_concrete_TypeRef()) };
            if result == kAXErrorSuccess {
                Ok(())
            } else {
                Err(format!(
                    "Discord’s mute switch could not be pressed ({result})."
                ))
            }
        }
    }

    fn find(elements: Vec<Element>, matches: impl Fn(&Element) -> bool) -> Option<Element> {
        let deadline = Instant::now() + Duration::from_millis(450);
        let mut queue = VecDeque::from(elements);
        for _ in 0..200 {
            let element = queue.pop_front()?;
            if Instant::now() >= deadline {
                break;
            }
            if matches(&element) {
                return Some(element);
            }
            queue.extend(element.elements("AXChildren"));
        }
        None
    }

    pub fn mute_control(processes: &[u32], toggle: bool) -> Result<Option<bool>, String> {
        for &pid in processes {
            let application = unsafe { AXUIElementCreateApplication(pid as i32) };
            if application.is_null() {
                continue;
            }
            let application =
                Element(unsafe { CFType::wrap_under_create_rule(application.cast()) });
            unsafe { AXUIElementSetMessagingTimeout(application.raw(), 0.2) };
            // Electron exposes its web controls to accessibility clients after this flag is set.
            if ACCESSIBLE_DISCORD.load(Ordering::Relaxed) != pid {
                let attribute = CFString::new("AXManualAccessibility");
                let result = unsafe {
                    AXUIElementSetAttributeValue(
                        application.raw(),
                        attribute.as_concrete_TypeRef(),
                        CFBoolean::true_value().as_CFTypeRef(),
                    )
                };
                if result == kAXErrorSuccess {
                    ACCESSIBLE_DISCORD.store(pid, Ordering::Relaxed);
                }
            }
            let Some(panel) = find(application.elements("AXWindows"), |element| {
                element.named(|name| name == "User status and settings")
            }) else {
                continue;
            };
            let Some(control) = find(panel.elements("AXChildren"), |element| {
                element.named(|name| name == "Mute" || name == "Unmute")
                    && element.switch_value().is_some()
            }) else {
                continue;
            };
            let muted = control.switch_value();
            if toggle && muted.is_some() {
                control.press()?;
            }
            return Ok(muted);
        }
        Ok(None)
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use windows::{
        core::BSTR,
        Win32::{
            System::{
                Com::{
                    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                    COINIT_MULTITHREADED,
                },
                Variant::VARIANT,
            },
            UI::Accessibility::{
                CUIAutomation, IUIAutomation, IUIAutomationTogglePattern, ToggleState_Off,
                ToggleState_On, TreeScope_Children, TreeScope_Descendants, UIA_NamePropertyId,
                UIA_ProcessIdPropertyId, UIA_TogglePatternId,
            },
        },
    };

    pub fn can_access(_: bool) -> bool {
        true
    }

    struct Com;

    impl Com {
        fn new() -> windows::core::Result<Self> {
            unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok()?;
            Ok(Self)
        }
    }

    impl Drop for Com {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }

    unsafe fn inspect(processes: &[u32], toggle: bool) -> windows::core::Result<Option<bool>> {
        let _com = Com::new()?;
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let root = automation.GetRootElement()?;
        let panel_name = VARIANT::from(BSTR::from("User status and settings"));
        let panel_filter = automation.CreatePropertyCondition(UIA_NamePropertyId, &panel_name)?;
        let mute = automation
            .CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from("Mute")))?;
        let unmute = automation
            .CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from("Unmute")))?;
        let controls = automation.CreateOrCondition(&mute, &unmute)?;
        for &pid in processes {
            let process = automation
                .CreatePropertyCondition(UIA_ProcessIdPropertyId, &VARIANT::from(pid as i32))?;
            let windows = root.FindAll(TreeScope_Children, &process)?;
            for index in 0..windows.Length()? {
                let window = windows.GetElement(index)?;
                let Ok(panel) = window.FindFirst(TreeScope_Descendants, &panel_filter) else {
                    continue;
                };
                let Ok(control) = panel.FindFirst(TreeScope_Descendants, &controls) else {
                    continue;
                };
                let Ok(pattern) =
                    control.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                else {
                    continue;
                };
                let state = pattern.CurrentToggleState()?;
                if state != ToggleState_On && state != ToggleState_Off {
                    continue;
                }
                if toggle {
                    pattern.Toggle()?;
                }
                return Ok(Some(state == ToggleState_On));
            }
        }
        Ok(None)
    }

    pub fn mute_control(processes: &[u32], toggle: bool) -> Result<Option<bool>, String> {
        unsafe { inspect(processes, toggle) }.map_err(|error| error.to_string())
    }
}
