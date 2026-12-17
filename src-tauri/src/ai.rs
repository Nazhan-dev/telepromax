use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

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

struct TempPayloadGuard(PathBuf);

impl Drop for TempPayloadGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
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

fn run_curl_post(url: &str, headers: &[(&str, &str)], payload_path: &PathBuf) -> Result<String, String> {
    let mut args: Vec<String> = vec![
        "-sS".to_string(),
        "-X".to_string(),
        "POST".to_string(),
        "--max-time".to_string(),
        "45".to_string(),
    ];
    for (k, v) in headers {
        args.push("-H".to_string());
        args.push(format!("{k}: {v}"));
    }
    args.push("--data-binary".to_string());
    args.push(format!("@{}", payload_path.to_string_lossy()));
    args.push(url.to_string());

    #[cfg(windows)]
    let output = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("curl.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args(&args)
            .output()
    };

    #[cfg(not(windows))]
    let output = Command::new("curl").args(&args).output();

    let out = output.map_err(|e| format!("Could not invoke curl: {e}"))?;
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
pub async fn organize_script_with_ai(request: AiOrganizeRequest) -> Result<AiOrganizeResponse, String> {
    let api_key = request.api_key.trim().to_string();
    if api_key.is_empty() {
        return Err("Please enter your free API key in the AI Organizer panel first.".to_string());
    }
    if request.content.trim().is_empty() {
        return Err("Your script is empty — paste some notes or draft text first.".to_string());
    }

    let (system_prompt, user_prompt) = build_prompts(&request);
    let provider = request.provider.trim().to_lowercase();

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
