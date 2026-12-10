// One freehand drawing: Excalidraw, loaded only on a spec page, editing the <id>.excalidraw file it is given.
// The file is plain Excalidraw scene JSON, so the agent writes it too, and it may hold minimal
// "skeleton" elements (type, x, y, width, height, label, arrow start/end) that Excalidraw fills in.
// The scene shown is whatever the server holds until the captain draws; then their drawing is the
// draft that useSpecFile saves, and an agent edit in the meantime becomes a take-theirs / keep-mine choice.
import './assetPath';
import { Excalidraw, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useEffect, useRef, useState } from 'react';
import type { SpecFile } from './useSpecFile';

type Scene = Parameters<typeof convertToExcalidrawElements>[0];
type Elements = ReturnType<typeof convertToExcalidrawElements>;

export const parseScene = (text: string): Elements => {
  if (!text.trim()) return [];
  try {
    const d = JSON.parse(text);
    return convertToExcalidrawElements((Array.isArray(d?.elements) ? d.elements : []) as Scene, { regenerateIds: false });
  } catch {
    return [];
  }
};
// What identifies a drawing: element ids and versions (a change bumps the version), never key order or defaults.
const sig = (els: readonly { id: string; version: number; versionNonce: number; isDeleted?: boolean }[]) =>
  els.filter((e) => !e.isDeleted).map((e) => `${e.id}.${e.version}.${e.versionNonce}`).join(',');
const serialize = (els: readonly object[]) =>
  JSON.stringify({ type: 'excalidraw', version: 2, source: 'quartermaster-deck', elements: els.filter((e) => !(e as { isDeleted?: boolean }).isDeleted), appState: { viewBackgroundColor: '#ffffff' }, files: {} }, null, 2) + '\n';

export default function Canvas({ file }: { file: SpecFile }) {
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const shown = useRef<string | null>(null); // signature of the scene on screen
  const [initial] = useState(() => {
    const elements = parseScene(file.text);
    shown.current = sig(elements);
    return { elements, appState: { viewBackgroundColor: '#ffffff' }, scrollToContent: true };
  });
  const dark = document.documentElement.getAttribute('data-mode') === 'dark';

  // The server's version changed under us (the agent edited it, or the captain took its side): show it.
  useEffect(() => {
    if (file.dirty) return; // the text is the captain's own draft
    const els = parseScene(file.text);
    if (!api.current || sig(els) === shown.current) return;
    shown.current = sig(els);
    api.current.updateScene({ elements: els });
    api.current.scrollToContent(els, { fitToViewport: true });
  }, [file.text, file.dirty]);

  return (
    <div className="h-[560px] overflow-hidden rounded-md border border-border" data-testid="spec-canvas">
      <Excalidraw
        excalidrawAPI={(a) => {
          api.current = a;
        }}
        initialData={initial}
        theme={dark ? 'dark' : 'light'}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } }}
        onChange={(els) => {
          const s = sig(els);
          if (s === shown.current) return;
          shown.current = s;
          file.edit(serialize(els));
        }}
      />
    </div>
  );
}
