use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

const DEFAULT_MODEL_FILENAME: &str = "vosk-model-small-en-us-0.15.tar.gz";
const DEFAULT_MODEL_URL: &str =
    "https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz";
const EXPECTED_MODEL_BYTES: u64 = 41_205_931;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelInfo {
    pub installed: bool,
    pub path: String,
    pub size_bytes: u64,
    pub model_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

fn resolve_model_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let models_dir = base.join("models");
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Failed to create models directory: {e}"))?;
    Ok(models_dir.join(DEFAULT_MODEL_FILENAME))
}

fn build_model_info(path: &PathBuf) -> VoiceModelInfo {
    let size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    // Any valid Vosk small archive is > 5 MB
    let installed = path.exists() && size_bytes > 5_000_000;
    VoiceModelInfo {
        installed,
        path: path.to_string_lossy().to_string(),
        size_bytes,
        model_name: DEFAULT_MODEL_FILENAME.to_string(),
    }
}

#[tauri::command]
pub fn get_voice_model_info(app: AppHandle) -> Result<VoiceModelInfo, String> {
    let path = resolve_model_path(&app)?;
    Ok(build_model_info(&path))
}

#[tauri::command]
pub async fn download_voice_model(app: AppHandle) -> Result<VoiceModelInfo, String> {
    let target_path = resolve_model_path(&app)?;
    let existing = build_model_info(&target_path);
    if existing.installed {
        return Ok(existing);
    }

    let part_path = target_path.with_extension("tar.gz.part");
    let _ = fs::remove_file(&part_path);

    let done = Arc::new(AtomicBool::new(false));
    let done_monitor = done.clone();
    let app_monitor = app.clone();
    let part_monitor = part_path.clone();

    // Emit live download progress by polling the growing .part file
    let monitor_handle = std::thread::spawn(move || {
        while !done_monitor.load(Ordering::Relaxed) {
            let downloaded = fs::metadata(&part_monitor).map(|m| m.len()).unwrap_or(0);
            let pct = ((downloaded as f64 / EXPECTED_MODEL_BYTES as f64) * 99.0)
                .clamp(0.0, 99.0) as u8;
            let _ = app_monitor.emit(
                "telepromax:voice-model-progress",
                VoiceModelProgress {
                    downloaded_bytes: downloaded,
                    total_bytes: EXPECTED_MODEL_BYTES,
                    percent: pct,
                },
            );
            std::thread::sleep(Duration::from_millis(250));
        }
    });

    let part_for_dl = part_path.clone();
    let dl_result = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        let output = {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            Command::new("curl.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .args([
                    "-L",
                    "--fail",
                    "--silent",
                    "--show-error",
                    "-o",
                    &part_for_dl.to_string_lossy(),
                    DEFAULT_MODEL_URL,
                ])
                .output()
        };

        #[cfg(not(windows))]
        let output = Command::new("curl")
            .args([
                "-L",
                "--fail",
                "--silent",
                "--show-error",
                "-o",
                &part_for_dl.to_string_lossy(),
                DEFAULT_MODEL_URL,
            ])
            .output();

        match output {
            Ok(out) if out.status.success() => Ok(()),
            Ok(out) => {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Err(if stderr.is_empty() {
                    format!("Download failed with exit status {}", out.status)
                } else {
                    format!("Download failed: {stderr}")
                })
            }
            Err(e) => Err(format!("Could not invoke curl to download model: {e}")),
        }
    })
    .await
    .map_err(|e| format!("Download task interrupted: {e}"))?;

    done.store(true, Ordering::Relaxed);
    let _ = monitor_handle.join();

    if let Err(err) = dl_result {
        let _ = fs::remove_file(&part_path);
        return Err(err);
    }

    let size = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
    if size < 5_000_000 {
        let _ = fs::remove_file(&part_path);
        return Err("Downloaded file was incomplete or invalid.".to_string());
    }

    let _ = fs::remove_file(&target_path);
    fs::rename(&part_path, &target_path)
        .map_err(|e| format!("Failed to finalize model file: {e}"))?;

    let _ = app.emit(
        "telepromax:voice-model-progress",
        VoiceModelProgress {
            downloaded_bytes: size,
            total_bytes: size,
            percent: 100,
        },
    );

    Ok(build_model_info(&target_path))
}

#[tauri::command]
pub fn import_voice_model(app: AppHandle, source_path: String) -> Result<VoiceModelInfo, String> {
    let target_path = resolve_model_path(&app)?;
    let src = PathBuf::from(&source_path);
    if !src.exists() {
        return Err("Selected model file does not exist.".to_string());
    }
    fs::copy(&src, &target_path).map_err(|e| format!("Failed to copy model file: {e}"))?;
    Ok(build_model_info(&target_path))
}

#[tauri::command]
pub fn delete_voice_model(app: AppHandle) -> Result<VoiceModelInfo, String> {
    let target_path = resolve_model_path(&app)?;
    if target_path.exists() {
        fs::remove_file(&target_path).map_err(|e| format!("Failed to delete model file: {e}"))?;
    }
    Ok(build_model_info(&target_path))
}
