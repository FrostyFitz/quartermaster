// The save state and the two things that can go wrong with a live-synced spec file, shared by the
// text pane and every drawing card.
import { Button } from '../components/ui';
import type { SpecFile } from './useSpecFile';

export function SyncStatus({ file }: { file: SpecFile }) {
  return <span className="text-[12px] text-muted" aria-live="polite">{file.conflict ? '' : file.error ? 'Not saved' : file.dirty ? 'Saving...' : 'Saved'}</span>;
}

export function SyncNotices({ file }: { file: SpecFile }) {
  return (
    <>
      {file.conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-warn-subtle px-2.5 py-2 text-[12.5px] text-warn-text">
          <span className="min-w-0 flex-1">The agent changed this while you were editing, so your edit is not saved yet.</span>
          <Button variant="ghost" className="border border-border-strong" onClick={file.takeTheirs}>Take the agent&apos;s version</Button>
          <Button variant="ghost" className="border border-border-strong" onClick={file.keepMine}>Keep mine</Button>
        </div>
      )}
      {file.error && <p role="alert" className="rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">{file.error}</p>}
    </>
  );
}
