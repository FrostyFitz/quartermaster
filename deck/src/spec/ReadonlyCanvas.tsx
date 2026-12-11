// A teammate's drawing: Excalidraw in view mode, never editable and never saved anywhere.
import './assetPath';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { useMemo } from 'react';
import { parseScene } from './Canvas';

export default function ReadonlyCanvas({ content }: { content: string }) {
  const initial = useMemo(() => ({ elements: parseScene(content), appState: { viewBackgroundColor: '#ffffff' }, scrollToContent: true }), [content]);
  const dark = document.documentElement.getAttribute('data-mode') === 'dark';
  return (
    <div className="h-[420px] overflow-hidden rounded-md border border-border">
      <Excalidraw key={content.length} initialData={initial} viewModeEnabled theme={dark ? 'dark' : 'light'} UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false, export: false } }} />
    </div>
  );
}
