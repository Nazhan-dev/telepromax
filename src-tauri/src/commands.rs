use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State};

use crate::win32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeState {
    pub stealth_enabled: bool,
    pub stealth_mode: String,
    pub click_through: bool,
    pub studio_fullscreen: bool,
    pub studio_monitor_index: usize,
    pub prompter_visible: bool,
    pub always_on_top: bool,
}

impl Default for NativeState {
    fn default() -> Self {
        Self {
            stealth_enabled: true,
            stealth_mode: "off".to_string(),
            click_through: false,
            studio_fullscreen: false,
            studio_monitor_index: 0,
            prompter_visible: true,
            always_on_top: true,
        }
    }
}

pub struct AppNativeState(pub Mutex<NativeState>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

pub fn emit_native_state(app: &AppHandle, state: &NativeState) {
    let _ = app.emit("telepromax:native-state", state.clone());
}

fn get_prompter(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window("prompter")
        .ok_or_else(|| "Prompter window not found".to_string())
}

#[tauri::command]
pub fn get_native_state(state: State<'_, AppNativeState>) -> Result<NativeState, String> {
    let guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
    Ok(guard.clone())
}

pub fn apply_stealth_internal(app: &AppHandle, enabled: bool) -> Result<NativeState, String> {
    let prompter = get_prompter(app)?;
    let mode = win32::apply_capture_exclusion(&prompter, enabled)?;

    let state = app.state::<AppNativeState>();
    let snapshot = {
        let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.stealth_enabled = enabled;
        guard.stealth_mode = mode;
        guard.clone()
    };

    emit_native_state(app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn set_stealth_mode(app: AppHandle, enabled: bool) -> Result<NativeState, String> {
    apply_stealth_internal(&app, enabled)
}

pub fn apply_click_through_internal(app: &AppHandle, enabled: bool) -> Result<NativeState, String> {
    let prompter = get_prompter(app)?;
    prompter
        .set_ignore_cursor_events(enabled)
        .map_err(|e| format!("Failed to set click-through: {e}"))?;

    let state = app.state::<AppNativeState>();
    let snapshot = {
        let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.click_through = enabled;
        guard.clone()
    };

    emit_native_state(app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn set_click_through(app: AppHandle, enabled: bool) -> Result<NativeState, String> {
    apply_click_through_internal(&app, enabled)
}

pub fn toggle_click_through_internal(app: &AppHandle) -> Result<NativeState, String> {
    let current = {
        let state = app.state::<AppNativeState>();
        let guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.click_through
    };
    apply_click_through_internal(app, !current)
}

#[tauri::command]
pub fn toggle_click_through(app: AppHandle) -> Result<NativeState, String> {
    toggle_click_through_internal(&app)
}

#[tauri::command]
pub fn set_always_on_top(app: AppHandle, enabled: bool) -> Result<NativeState, String> {
    let prompter = get_prompter(&app)?;
    prompter
        .set_always_on_top(enabled)
        .map_err(|e| format!("Failed to set always-on-top: {e}"))?;

    let state = app.state::<AppNativeState>();
    let snapshot = {
        let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.always_on_top = enabled;
        guard.clone()
    };

    emit_native_state(&app, &snapshot);
    Ok(snapshot)
}

pub fn toggle_prompter_visibility_internal(app: &AppHandle) -> Result<NativeState, String> {
    let prompter = get_prompter(app)?;
    let visible = prompter.is_visible().unwrap_or(true);
    if visible {
        prompter.hide().map_err(|e| format!("Failed to hide prompter: {e}"))?;
    } else {
        prompter.show().map_err(|e| format!("Failed to show prompter: {e}"))?;
    }

    let state = app.state::<AppNativeState>();
    let snapshot = {
        let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.prompter_visible = !visible;
        guard.clone()
    };

    emit_native_state(app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn toggle_prompter_visibility(app: AppHandle) -> Result<NativeState, String> {
    toggle_prompter_visibility_internal(&app)
}

#[tauri::command]
pub fn set_prompter_visible(app: AppHandle, visible: bool) -> Result<NativeState, String> {
    let prompter = get_prompter(&app)?;
    if visible {
        prompter.show().map_err(|e| format!("Failed to show prompter: {e}"))?;
    } else {
        prompter.hide().map_err(|e| format!("Failed to hide prompter: {e}"))?;
    }

    let state = app.state::<AppNativeState>();
    let snapshot = {
        let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.prompter_visible = visible;
        guard.clone()
    };

    emit_native_state(&app, &snapshot);
    Ok(snapshot)
}

pub fn show_editor_internal(app: &AppHandle) -> Result<(), String> {
    if let Some(editor) = app.get_webview_window("editor") {
        let _ = editor.unminimize();
        let _ = editor.show();
        let _ = editor.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn show_editor_window(app: AppHandle) -> Result<(), String> {
    show_editor_internal(&app)
}

#[tauri::command]
pub fn list_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let prompter = get_prompter(&app)?;
    let primary = prompter.primary_monitor().ok().flatten();
    let monitors = prompter
        .available_monitors()
        .map_err(|e| format!("Failed to enumerate monitors: {e}"))?;

    let mut result = Vec::with_capacity(monitors.len());
    for (index, m) in monitors.into_iter().enumerate() {
        let pos = m.position();
        let size = m.size();
        let is_primary = primary
            .as_ref()
            .map(|p| p.position() == pos && p.size() == size)
            .unwrap_or(index == 0);
        let raw_name = m
            .name()
            .map(|n| n.to_string())
            .unwrap_or_else(|| format!("Display {}", index + 1));
        result.push(MonitorInfo {
            index,
            name: raw_name,
            width: size.width,
            height: size.height,
            x: pos.x,
            y: pos.y,
            scale_factor: m.scale_factor(),
            is_primary,
        });
    }
    Ok(result)
}

pub fn snap_prompter_internal(
    app: &AppHandle,
    anchor: &str,
    width: f64,
    height: f64,
    monitor_index: Option<usize>,
) -> Result<NativeState, String> {
    let prompter = get_prompter(app)?;

    // Exit fullscreen first if currently in studio mode
    let _ = prompter.set_fullscreen(false);

    let monitors = prompter
        .available_monitors()
        .map_err(|e| format!("Failed to get monitors: {e}"))?;

    let target_monitor = match monitor_index.and_then(|idx| monitors.get(idx).cloned()) {
        Some(m) => m,
        None => prompter
            .primary_monitor()
            .ok()
            .flatten()
            .or_else(|| monitors.into_iter().next())
            .ok_or_else(|| "No monitor detected".to_string())?,
    };

    let scale = target_monitor.scale_factor();
    let mon_pos = target_monitor.position();
    let mon_size = target_monitor.size();

    let phys_w = (width.clamp(320.0, 1920.0) * scale).round() as u32;
    let phys_h = (height.clamp(120.0, 1080.0) * scale).round() as u32;
    let clamped_w = phys_w.min(mon_size.width);
    let clamped_h = phys_h.min(mon_size.height);
    let top_margin = (8.0 * scale).round() as i32;
    let side_margin = (16.0 * scale).round() as i32;

    let (x, y) = match anchor {
        "top-left" => (mon_pos.x + side_margin, mon_pos.y + top_margin),
        "top-right" => (
            mon_pos.x + mon_size.width as i32 - clamped_w as i32 - side_margin,
            mon_pos.y + top_margin,
        ),
        "center" => (
            mon_pos.x + (mon_size.width as i32 - clamped_w as i32) / 2,
            mon_pos.y + (mon_size.height as i32 - clamped_h as i32) / 2,
        ),
        _ => (
            // top-center: directly below the top-bezel webcam lens
            mon_pos.x + (mon_size.width as i32 - clamped_w as i32) / 2,
            mon_pos.y + top_margin,
        ),
    };

    prompter
        .set_size(PhysicalSize::new(clamped_w, clamped_h))
        .map_err(|e| format!("Failed to resize prompter: {e}"))?;
    prompter
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| format!("Failed to position prompter: {e}"))?;
    let _ = prompter.show();

    let state = app.state::<AppNativeState>();
    let snapshot = {
        let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
        guard.studio_fullscreen = false;
        guard.prompter_visible = true;
        guard.clone()
    };

    emit_native_state(app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn snap_prompter_to_webcam(
    app: AppHandle,
    anchor: String,
    width: f64,
    height: f64,
    monitor_index: Option<usize>,
) -> Result<NativeState, String> {
    snap_prompter_internal(&app, &anchor, width, height, monitor_index)
}

#[tauri::command]
pub fn set_studio_fullscreen(
    app: AppHandle,
    enabled: bool,
    monitor_index: usize,
) -> Result<NativeState, String> {
    let prompter = get_prompter(&app)?;

    if enabled {
        let monitors = prompter
            .available_monitors()
            .map_err(|e| format!("Failed to list monitors: {e}"))?;
        let target = monitors
            .get(monitor_index)
            .or_else(|| monitors.first())
            .ok_or_else(|| "No monitor available for studio mode".to_string())?;

        // Disable click-through in studio fullscreen so the operator can interact if needed
        let _ = prompter.set_ignore_cursor_events(false);
        let _ = prompter.set_fullscreen(false);
        let _ = prompter.set_position(PhysicalPosition::new(target.position().x, target.position().y));
        let _ = prompter.set_size(PhysicalSize::new(target.size().width, target.size().height));
        prompter
            .set_fullscreen(true)
            .map_err(|e| format!("Failed to enter fullscreen studio mode: {e}"))?;
        let _ = prompter.show();

        let state = app.state::<AppNativeState>();
        let snapshot = {
            let mut guard = state.0.lock().map_err(|_| "State lock poisoned".to_string())?;
            guard.studio_fullscreen = true;
            guard.studio_monitor_index = monitor_index;
            guard.click_through = false;
            guard.prompter_visible = true;
            guard.clone()
        };
        emit_native_state(&app, &snapshot);
        Ok(snapshot)
    } else {
        snap_prompter_internal(&app, "top-center", 760.0, 260.0, Some(monitor_index))
    }
}
