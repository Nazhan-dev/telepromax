import React from 'react';
import ReactDOM from 'react-dom/client';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { EditorApp } from './windows/editor/EditorApp';
import { PrompterApp } from './windows/prompter/PrompterApp';
import './index.css';

function resolveWindowLabel(): string {
  try {
    return getCurrentWebviewWindow().label;
  } catch {
    const params = new URLSearchParams(window.location.search);
    return params.get('window') === 'prompter' ? 'prompter' : 'editor';
  }
}

const label = resolveWindowLabel();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {label === 'prompter' ? <PrompterApp /> : <EditorApp />}
  </React.StrictMode>
);
