use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiOrganizeRequest {
    pub provider: String,
    pub api_key: String,
    pub model: String,
    pub title: String,
    pub content: String,
    pub style: String,
    pub wpm: u32,
    pub target_minutes: u32,
    pub add_chapters: bool,
    pub add_cues: bool,
    pub add_emphasis: bool,
    pub custom_prompt: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiOrganizeResponse {
    pub organized_content: String,
    pub suggested_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct EncryptedKeyVault {
    gemini: Option<String>,
    groq: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiKeyStatus {
    pub gemini_saved: bool,
    pub gemini_masked: String,
    pub groq_saved: bool,
    pub groq_masked: String,
}

struct TempPayloadGuard(PathBuf);

impl Drop for TempPayloadGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_decode(hex: &str) -> Result<Vec<u8>, String> {
    let clean = hex.trim();
    if clean.len() % 2 != 0 {
        return Err("Invalid encrypted key encoding.".to_string());
    }
    let bytes = clean.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks_exact(2) {
        let hi = (pair[0] as char)
            .to_digit(16)
            .ok_or_else(|| "Invalid hex character in vault.".to_string())?;
        let lo = (pair[1] as char)
            .to_digit(16)
            .ok_or_else(|| "Invalid hex character in vault.".to_string())?;
        out.push(((hi << 4) | lo) as u8);
    }
    Ok(out)
}

#[cfg(windows)]
fn dpapi_encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
    use core::ffi::c_void;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptProtectData(
            &mut in_blob,
            PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("Windows DPAPI encryption failed: {e}"))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let result = slice.to_vec();
        if !out_blob.pbData.is_null() {
            let _ = LocalFree(HLOCAL(out_blob.pbData as *mut c_void));
        }
        Ok(result)
    }
}

#[cfg(windows)]
fn dpapi_decrypt(cipher: &[u8]) -> Result<Vec<u8>, String> {
    use core::ffi::c_void;
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptUnprotectData(
            &mut in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("Windows DPAPI decryption failed: {e}"))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let result = slice.to_vec();
        if !out_blob.pbData.is_null() {
            let _ = LocalFree(HLOCAL(out_blob.pbData as *mut c_void));
        }
        Ok(result)
    }
}

#[cfg(not(windows))]
fn dpapi_encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
    Ok(plain.to_vec())
}

#[cfg(not(windows))]
fn dpapi_decrypt(cipher: &[u8]) -> Result<Vec<u8>, String> {
    Ok(cipher.to_vec())
}

fn resolve_vault_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
    fs::create_dir_all(&base).map_err(|e| format!("Failed to prepare app data directory: {e}"))?;
    Ok(base.join("ai-keys.vault.json"))
}

fn load_vault(app: &AppHandle) -> Result<EncryptedKeyVault, String> {
    let path = resolve_vault_path(app)?;
    if !path.exists() {
        return Ok(EncryptedKeyVault::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read key vault: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("Corrupted key vault: {e}"))
}

fn write_vault(app: &AppHandle, vault: &EncryptedKeyVault) -> Result<(), String> {
    let path = resolve_vault_path(app)?;
    let serialized =
        serde_json::to_string_pretty(vault).map_err(|e| format!("Failed to encode key vault: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("Failed to write key vault: {e}"))
}

fn mask_key(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let prefix: String = chars.iter().take(4).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{prefix}••••••{suffix}")
}

fn decrypt_provider_key(vault: &EncryptedKeyVault, provider: &str) -> Result<Option<String>, String> {
    let entry = match provider {
        "gemini" => vault.gemini.as_deref(),
        "groq" => vault.groq.as_deref(),
        _ => return Err(format!("Unsupported provider: {provider}")),
    };
    let Some(hex_blob) = entry else {
        return Ok(None);
    };
    let cipher = hex_decode(hex_blob)?;
    let plain_bytes = dpapi_decrypt(&cipher)?;
    let key = String::from_utf8(plain_bytes)
        .map_err(|_| "Stored API key is not valid UTF-8.".to_string())?;
    let trimmed = key.trim().to_string();
    if trimmed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(trimmed))
    }
}

fn build_key_status(vault: &EncryptedKeyVault) -> AiKeyStatus {
    let gemini_plain = decrypt_provider_key(vault, "gemini").ok().flatten();
    let groq_plain = decrypt_provider_key(vault, "groq").ok().flatten();

    AiKeyStatus {
        gemini_saved: gemini_plain.is_some(),
        gemini_masked: gemini_plain.as_deref().map(mask_key).unwrap_or_default(),
        groq_saved: groq_plain.is_some(),
        groq_masked: groq_plain.as_deref().map(mask_key).unwrap_or_default(),
    }
}

#[tauri::command]
pub fn get_ai_key_status(app: AppHandle) -> Result<AiKeyStatus, String> {
    let vault = load_vault(&app)?;
    Ok(build_key_status(&vault))
}

#[tauri::command]
pub fn save_ai_api_key(app: AppHandle, provider: String, api_key: String) -> Result<AiKeyStatus, String> {
    let prov = provider.trim().to_lowercase();
    if prov != "gemini" && prov != "groq" {
        return Err(format!("Unsupported AI provider: {provider}"));
    }

    let trimmed = api_key.trim();
    if trimmed.contains('\r') || trimmed.contains('\n') {
        return Err("API key must not contain newline characters.".to_string());
    }

    let mut vault = load_vault(&app)?;
    let encrypted_opt = if trimmed.is_empty() {
        None
    } else {
        let encrypted = dpapi_encrypt(trimmed.as_bytes())?;
        Some(hex_encode(&encrypted))
    };

    if prov == "gemini" {
        vault.gemini = encrypted_opt;
    } else {
        vault.groq = encrypted_opt;
    }

    write_vault(&app, &vault)?;
    Ok(build_key_status(&vault))
}

#[tauri::command]
pub fn clear_ai_api_key(app: AppHandle, provider: String) -> Result<AiKeyStatus, String> {
    save_ai_api_key(app, provider, String::new())
}

fn build_prompts(req: &AiOrganizeRequest) -> (String, String) {
    let style_guide = match req.style.as_str() {
        "conversational" => {
            "Rewrite into a warm, natural, conversational spoken delivery as if speaking directly to one person on camera."
        }
        "punchy" => {
            "Make sentences crisp, energetic, and concise (short 1-sentence beats with strong hooks and minimal filler)."
        }
        "formal" => {
            "Polish into clear, poised, executive keynote phrasing with confident pacing and clean transitions."
        }
        _ => {
            "Preserve the speaker's voice and core meaning while cleaning grammar, removing clutter, and formatting for effortless teleprompter reading."
        }
    };

    let chapters_rule = if req.add_chapters {
        "- Group logical sections with `# Chapter Title` headings on their own line."
    } else {
        "- Do not add `#` headings unless they are already present."
    };

    let cues_rule = if req.add_cues {
        "- Insert brief uppercase stage cues like `[PAUSE]`, `[BREATHE]`, or `[SMILE]` sparingly at natural transition or emphasis beats."
    } else {
        "- Do not insert bracketed stage cues like `[PAUSE]`."
    };

    let emphasis_rule = if req.add_emphasis {
        "- Wrap key phrases, numbers, or vocal-stress words in `**bold**` (sparingly, 1-2 per paragraph)."
    } else {
        "- Do not add `**bold**` emphasis markers."
    };

    let length_rule = if req.target_minutes > 0 {
        let target_words = req.target_minutes.saturating_mul(req.wpm.max(80));
        format!(
            "- Target approximately {} minutes of speaking time (~{} words at {} WPM).",
            req.target_minutes, target_words, req.wpm
        )
    } else {
        "- Keep roughly the same overall length and cover all key points from the input.".to_string()
    };

    let custom_rule = if req.custom_prompt.trim().is_empty() {
        String::new()
    } else {
        format!("\nAdditional user instruction: {}", req.custom_prompt.trim())
    };

    let system_prompt = format!(
        "You are an expert broadcast teleprompter script editor.\n\
         {style_guide}\n\
         Formatting rules for TeleproMax:\n\
         - Break text into short, breath-friendly spoken paragraphs (1-2 sentences each, separated by blank lines).\n\
         - Write spoken prose, never bullet lists or markdown tables.\n\
         {chapters_rule}\n\
         {cues_rule}\n\
         {emphasis_rule}\n\
         {length_rule}\n\
         - Output ONLY the final teleprompter script text — no commentary, no preamble, and no wrapping code fences.{custom_rule}"
    );

    let user_prompt = format!(
        "Script Title: {}\n\nRaw Notes / Draft:\n{}",
        if req.title.trim().is_empty() {
            "Untitled Script"
        } else {
            req.title.trim()
        },
        req.content.trim()
    );

    (system_prompt, user_prompt)
}

fn strip_code_fences(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("```") {
        let mut lines: Vec<&str> = trimmed.lines().collect();
        if !lines.is_empty() && lines[0].trim_start().starts_with("```") {
            lines.remove(0);
        }
        if !lines.is_empty() && lines.last().map(|l| l.trim() == "```").unwrap_or(false) {
            lines.pop();
        }
        return lines.join("\n").trim().to_string();
    }
    trimmed.to_string()
}

fn escape_curl_config_value(val: &str) -> String {
    val.replace('\\', "\\\\").replace('"', "\\\"")
}

fn run_curl_post(url: &str, headers: &[(&str, &str)], payload_path: &PathBuf) -> Result<String, String> {
    let mut config_lines = String::new();
    for (k, v) in headers {
        if k.contains('\r') || k.contains('\n') || v.contains('\r') || v.contains('\n') {
            return Err("Invalid newline character in request header.".to_string());
        }
        let combined = format!("{k}: {v}");
        config_lines.push_str(&format!(
            "header = \"{}\"\n",
            escape_curl_config_value(&combined)
        ));
    }

    let payload_arg = format!("@{}", payload_path.to_string_lossy());
    let args = [
        "-sS",
        "-X",
        "POST",
        "--max-time",
        "45",
        "--config",
        "-",
        "--data-binary",
        &payload_arg,
        url,
    ];

    #[cfg(windows)]
    let mut child = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("curl.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Could not invoke curl: {e}"))?
    };

    #[cfg(not(windows))]
    let mut child = Command::new("curl")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not invoke curl: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(config_lines.as_bytes())
            .map_err(|e| format!("Failed to pass headers securely to curl: {e}"))?;
    }

    let out = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting for network response: {e}"))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("Network request failed (exit {})", out.status)
        } else {
            format!("Network request failed: {stderr}")
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

#[tauri::command]
pub async fn organize_script_with_ai(
    app: AppHandle,
    request: AiOrganizeRequest,
) -> Result<AiOrganizeResponse, String> {
    let provider = request.provider.trim().to_lowercase();
    if provider != "gemini" && provider != "groq" {
        return Err(format!("Unsupported AI provider: {provider}"));
    }

    // Use draft key if typed, otherwise decrypt securely from the Windows DPAPI vault
    let api_key = if !request.api_key.trim().is_empty() {
        request.api_key.trim().to_string()
    } else {
        let vault = load_vault(&app)?;
        decrypt_provider_key(&vault, &provider)?.ok_or_else(|| {
            "No API key saved yet. Paste and save your free key in the AI Organizer panel first."
                .to_string()
        })?
    };

    if request.content.trim().is_empty() {
        return Err("Your script is empty — paste some notes or draft text first.".to_string());
    }

    let (system_prompt, user_prompt) = build_prompts(&request);

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = std::env::temp_dir().join(format!("telepromax_ai_{nonce}.json"));
    let _guard = TempPayloadGuard(tmp_path.clone());

    let (url, payload_value) = match provider.as_str() {
        "gemini" => {
            let model = if request.model.trim().is_empty() {
                "gemini-2.5-flash"
            } else {
                request.model.trim()
            };
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            );
            let body = json!({
                "systemInstruction": {
                    "parts": [{ "text": system_prompt }]
                },
                "contents": [{
                    "role": "user",
                    "parts": [{ "text": user_prompt }]
                }],
                "generationConfig": {
                    "temperature": 0.4
                }
            });
            (url, body)
        }
        "groq" => {
            let model = if request.model.trim().is_empty() {
                "llama-3.3-70b-versatile"
            } else {
                request.model.trim()
            };
            let url = "https://api.groq.com/openai/v1/chat/completions".to_string();
            let body = json!({
                "model": model,
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": user_prompt }
                ],
                "temperature": 0.4
            });
            (url, body)
        }
        other => return Err(format!("Unsupported AI provider: {other}")),
    };

    let serialized = serde_json::to_vec(&payload_value)
        .map_err(|e| format!("Failed to serialize AI payload: {e}"))?;
    fs::write(&tmp_path, serialized)
        .map_err(|e| format!("Failed to stage AI request payload: {e}"))?;

    let tmp_for_blocking = tmp_path.clone();
    let provider_for_blocking = provider.clone();
    let raw_response = tauri::async_runtime::spawn_blocking(move || match provider_for_blocking.as_str() {
        "gemini" => run_curl_post(
            &url,
            &[
                ("Content-Type", "application/json"),
                ("x-goog-api-key", &api_key),
            ],
            &tmp_for_blocking,
        ),
        "groq" => {
            let auth = format!("Bearer {api_key}");
            run_curl_post(
                &url,
                &[
                    ("Content-Type", "application/json"),
                    ("Authorization", &auth),
                ],
                &tmp_for_blocking,
            )
        }
        _ => Err("Invalid provider".to_string()),
    })
    .await
    .map_err(|e| format!("AI task interrupted: {e}"))??;

    let parsed: Value = serde_json::from_str(&raw_response)
        .map_err(|e| format!("Invalid JSON response from AI API: {e}"))?;

    if let Some(err_msg) = parsed
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
    {
        return Err(format!("AI API error: {err_msg}"));
    }

    let extracted = if provider == "gemini" {
        parsed
            .get("candidates")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(|p| p.get(0))
            .and_then(|p| p.get("text"))
            .and_then(|t| t.as_str())
    } else {
        parsed
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|t| t.as_str())
    };

    let text = extracted
        .map(strip_code_fences)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "AI returned an empty response. Check your API key and model name.".to_string())?;

    Ok(AiOrganizeResponse {
        organized_content: text,
        suggested_title: None,
    })
}
