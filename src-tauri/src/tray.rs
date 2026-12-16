use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter,
};

use crate::commands;

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_editor = MenuItem::with_id(app, "open_editor", "Open TeleproMax Controls", true, None::<&str>)?;
    let play_pause = MenuItem::with_id(app, "play_pause", "Play / Pause  (Ctrl+Shift+Space)", true, None::<&str>)?;
    let toggle_click = MenuItem::with_id(
        app,
        "toggle_click_through",
        "Toggle Click-Through Lock  (Ctrl+Shift+T)",
        true,
        None::<&str>,
    )?;
    let toggle_vis = MenuItem::with_id(
        app,
        "toggle_visibility",
        "Show / Hide Prompter  (Ctrl+Shift+H)",
        true,
        None::<&str>,
    )?;
    let snap_webcam = MenuItem::with_id(app, "snap_webcam", "Snap Prompter to Webcam", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit TeleproMax", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_editor,
            &play_pause,
            &toggle_click,
            &toggle_vis,
            &snap_webcam,
            &sep,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("telepromax-tray")
        .menu(&menu)
        .tooltip("TeleproMax — Teleprompter")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_editor" => {
                let _ = commands::show_editor_internal(app);
            }
            "play_pause" => {
                let _ = app.emit("telepromax:action", "toggle-play");
            }
            "toggle_click_through" => {
                let _ = commands::toggle_click_through_internal(app);
            }
            "toggle_visibility" => {
                let _ = commands::toggle_prompter_visibility_internal(app);
            }
            "snap_webcam" => {
                let _ = commands::snap_prompter_internal(app, "top-center", 760.0, 260.0, None);
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = commands::show_editor_internal(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
