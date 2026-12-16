use tauri::WebviewWindow;

#[cfg(windows)]
pub fn apply_capture_exclusion(window: &WebviewWindow, enabled: bool) -> Result<String, String> {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_MONITOR, WDA_NONE,
    };

    let raw_hwnd = window.hwnd().map_err(|e| format!("Failed to get HWND: {e}"))?;
    let hwnd = HWND(raw_hwnd.0 as *mut c_void);

    unsafe {
        if enabled {
            // WDA_EXCLUDEFROMCAPTURE (0x11) hides the window completely from OBS, Zoom, Teams, and screenshots on Win10 2004+ / Win11.
            if SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE).is_ok() {
                return Ok("exclude_from_capture".to_string());
            }
            // Fallback for older Windows 10 builds: renders black box in capture instead of content.
            if SetWindowDisplayAffinity(hwnd, WDA_MONITOR).is_ok() {
                return Ok("monitor_only".to_string());
            }
            Err("Windows rejected SetWindowDisplayAffinity for this window.".to_string())
        } else {
            SetWindowDisplayAffinity(hwnd, WDA_NONE)
                .map_err(|e| format!("Failed to clear display affinity: {e}"))?;
            Ok("off".to_string())
        }
    }
}

#[cfg(not(windows))]
pub fn apply_capture_exclusion(window: &WebviewWindow, enabled: bool) -> Result<String, String> {
    window
        .set_content_protected(enabled)
        .map_err(|e| format!("Failed to set content protection: {e}"))?;
    Ok(if enabled {
        "content_protected".to_string()
    } else {
        "off".to_string()
    })
}
