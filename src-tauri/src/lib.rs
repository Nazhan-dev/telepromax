mod ai;
mod commands;
mod tray;
mod voice;
mod win32;

use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use commands::{AppNativeState, NativeState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sc_play = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    let sc_up = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowUp);
    let sc_down = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::ArrowDown);
    let sc_click = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyT);
    let sc_hide = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyH);
    let sc_reset = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyR);

    tauri::Builder::default()
        .manage(AppNativeState(Mutex::new(NativeState::default())))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &sc_play {
                        let _ = app.emit("telepromax:action", "toggle-play");
                    } else if shortcut == &sc_up {
                        let _ = app.emit("telepromax:action", "speed-up");
                    } else if shortcut == &sc_down {
                        let _ = app.emit("telepromax:action", "speed-down");
                    } else if shortcut == &sc_reset {
                        let _ = app.emit("telepromax:action", "reset-scroll");
                    } else if shortcut == &sc_click {
                        let _ = commands::toggle_click_through_internal(app);
                    } else if shortcut == &sc_hide {
                        let _ = commands::toggle_prompter_visibility_internal(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle();

            // Register default global shortcuts (best-effort so conflicts never crash startup)
            let gs = app.global_shortcut();
            for sc in [sc_play, sc_up, sc_down, sc_click, sc_hide, sc_reset] {
                let _ = gs.register(sc);
            }

            // Build Windows system tray menu
            let _ = tray::setup_tray(handle);

            // Protect prompter from screen share/recording by default & snap near top-center webcam
            let _ = commands::apply_stealth_internal(handle, true);
            let _ = commands::snap_prompter_internal(handle, "top-center", 760.0, 260.0, None);

            // Lifecycle: closing Editor quits cleanly; closing Prompter just hides it
            if let Some(editor) = app.get_webview_window("editor") {
                let app_handle = handle.clone();
                editor.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { .. } = event {
                        app_handle.exit(0);
                    }
                });
            }

            if let Some(prompter) = app.get_webview_window("prompter") {
                let app_handle = handle.clone();
                prompter.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = commands::toggle_prompter_visibility_internal(&app_handle);
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_native_state,
            commands::set_stealth_mode,
            commands::set_click_through,
            commands::toggle_click_through,
            commands::set_always_on_top,
            commands::toggle_prompter_visibility,
            commands::set_prompter_visible,
            commands::show_editor_window,
            commands::list_monitors,
            commands::snap_prompter_to_webcam,
            commands::set_studio_fullscreen,
            voice::get_voice_model_info,
            voice::download_voice_model,
            voice::import_voice_model,
            voice::delete_voice_model,
            ai::organize_script_with_ai,
            ai::get_ai_key_status,
            ai::save_ai_api_key,
            ai::clear_ai_api_key,
            ai::list_ai_models,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TeleproMax");
}
