use tauri::{
    menu::{CheckMenuItem, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, State, Wry,
};

pub struct PluginMenus(pub Submenu<Wry>);

#[derive(serde::Deserialize)]
pub struct PluginMenu {
    label: String,
    items: Vec<PluginItem>,
}

#[derive(serde::Deserialize)]
struct PluginItem {
    label: String,
    action: Option<String>,
    checked: Option<bool>,
}

#[tauri::command]
pub fn tray_plugin_menus(
    app: AppHandle,
    state: State<'_, PluginMenus>,
    menus: Vec<PluginMenu>,
) -> tauri::Result<()> {
    let mut next = Vec::with_capacity(menus.len());
    for menu in menus {
        let submenu = Submenu::new(&app, display_label(&menu.label), true)?;
        for item in menu.items {
            let label = display_label(&item.label);
            let enabled = item.action.is_some();
            let id = item.action.map(|id| format!("plugin:{id}"));
            match (id, item.checked) {
                (Some(id), Some(checked)) => submenu.append(&CheckMenuItem::with_id(
                    &app,
                    id,
                    label,
                    enabled,
                    checked,
                    None::<&str>,
                )?)?,
                (Some(id), None) => {
                    submenu.append(&MenuItem::with_id(&app, id, label, enabled, None::<&str>)?)?
                }
                (None, Some(checked)) => submenu.append(&CheckMenuItem::new(
                    &app,
                    label,
                    enabled,
                    checked,
                    None::<&str>,
                )?)?,
                (None, None) => {
                    submenu.append(&MenuItem::new(&app, label, enabled, None::<&str>)?)?
                }
            };
        }
        next.push(submenu);
    }
    for old in state.0.items()? {
        state.0.remove(&old)?;
    }
    for submenu in &next {
        state.0.append(submenu)?;
    }
    if !next.is_empty() {
        state.0.append(&PredefinedMenuItem::separator(&app)?)?;
    }
    state.0.append(&manage_plugins(&app)?)
}

pub fn manage_plugins(app: &AppHandle) -> tauri::Result<MenuItem<Wry>> {
    MenuItem::with_id(app, "plugins", "Manage plugins", true, None::<&str>)
}

fn display_label(label: &str) -> String {
    label
        .chars()
        .take(150)
        .collect::<String>()
        .replace('&', "&&")
}
