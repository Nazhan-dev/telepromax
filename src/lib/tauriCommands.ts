import { invoke } from '@tauri-apps/api/core';
import type {
  AiKeyStatus,
  AiOrganizeRequest,
  AiOrganizeResponse,
  MonitorInfo,
  NativeState,
  VoiceModelInfo,
  WebcamAnchor,
} from '../types/teleprompter';

export async function getNativeState(): Promise<NativeState> {
  return invoke<NativeState>('get_native_state');
}

export async function setStealthMode(enabled: boolean): Promise<NativeState> {
  return invoke<NativeState>('set_stealth_mode', { enabled });
}

export async function setClickThrough(enabled: boolean): Promise<NativeState> {
  return invoke<NativeState>('set_click_through', { enabled });
}

export async function toggleClickThrough(): Promise<NativeState> {
  return invoke<NativeState>('toggle_click_through');
}

export async function setAlwaysOnTop(enabled: boolean): Promise<NativeState> {
  return invoke<NativeState>('set_always_on_top', { enabled });
}

export async function togglePrompterVisibility(): Promise<NativeState> {
  return invoke<NativeState>('toggle_prompter_visibility');
}

export async function setPrompterVisible(visible: boolean): Promise<NativeState> {
  return invoke<NativeState>('set_prompter_visible', { visible });
}

export async function showEditorWindow(): Promise<void> {
  return invoke<void>('show_editor_window');
}

export async function listMonitors(): Promise<MonitorInfo[]> {
  return invoke<MonitorInfo[]>('list_monitors');
}

export async function snapPrompterToWebcam(
  anchor: WebcamAnchor,
  width: number,
  height: number,
  monitorIndex?: number
): Promise<NativeState> {
  return invoke<NativeState>('snap_prompter_to_webcam', {
    anchor,
    width,
    height,
    monitorIndex: monitorIndex ?? null,
  });
}

export async function setStudioFullscreen(
  enabled: boolean,
  monitorIndex: number
): Promise<NativeState> {
  return invoke<NativeState>('set_studio_fullscreen', {
    enabled,
    monitorIndex,
  });
}

export async function getVoiceModelInfo(): Promise<VoiceModelInfo> {
  return invoke<VoiceModelInfo>('get_voice_model_info');
}

export async function downloadVoiceModel(): Promise<VoiceModelInfo> {
  return invoke<VoiceModelInfo>('download_voice_model');
}

export async function importVoiceModel(sourcePath: string): Promise<VoiceModelInfo> {
  return invoke<VoiceModelInfo>('import_voice_model', { sourcePath });
}

export async function deleteVoiceModel(): Promise<VoiceModelInfo> {
  return invoke<VoiceModelInfo>('delete_voice_model');
}

export async function organizeScriptWithAi(
  request: AiOrganizeRequest
): Promise<AiOrganizeResponse> {
  return invoke<AiOrganizeResponse>('organize_script_with_ai', { request });
}

export async function getAiKeyStatus(): Promise<AiKeyStatus> {
  return invoke<AiKeyStatus>('get_ai_key_status');
}

export async function saveAiApiKey(
  provider: 'gemini' | 'groq',
  apiKey: string
): Promise<AiKeyStatus> {
  return invoke<AiKeyStatus>('save_ai_api_key', { provider, apiKey });
}

export async function clearAiApiKey(provider: 'gemini' | 'groq'): Promise<AiKeyStatus> {
  return invoke<AiKeyStatus>('clear_ai_api_key', { provider });
}

export async function listAiModels(
  provider: 'gemini' | 'groq',
  apiKey = ''
): Promise<string[]> {
  return invoke<string[]>('list_ai_models', { provider, apiKey });
}
