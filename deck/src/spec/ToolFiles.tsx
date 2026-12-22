import { Check, X } from 'lucide-react';
import { Markdown } from '../components/Markdown';
import { Badge, Card, ErrorNotice, Meta } from '../components/ui';
import type { SpecTool } from '../lib/types';

const MARK: Record<string, string> = { proven: '✔', 'hand-written': '✘ hand-written', unproven: 'unproven' };

/** The spec an external tool wrote: read-only, in place of the editable spec pane. Changes go back to the worker as comments. */
export function ToolFiles({ tool }: { tool: SpecTool }) {
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-[15px] font-semibold text-text-strong">Spec from the {tool.name} tool</h2>
        <Meta>These files are read-only here. They live in git on the worker&apos;s branch, so to change one, use Ask for changes below: the worker edits the files and adopts them again, and your approval covers exactly the files shown.</Meta>
      </div>
      {tool.toolError && <ErrorNotice message={`The ${tool.name} tool's declaration could not be used. ${tool.toolError}`} />}
      {tool.summary.trim() && <Markdown text={tool.summary} />}
      {tool.proof && (
        <div>
          <p aria-label="Steps proven by the worker's session log" className="font-mono text-[12.5px] text-text">
            {tool.proof.map((p) => `${p.step} ${MARK[p.status] ?? p.status}`).join(' · ')}
          </p>
          <Meta>This shows a step was run, not that it was run well.{tool.proofRequired ? ' The tool requires proof, so an unproven step stops the approval request.' : ''}</Meta>
        </div>
      )}
      {tool.files.map((f) => (
        <details key={f.path} open={f.covered} className="rounded-md border border-border">
          <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 font-mono text-[12.5px] text-text-strong">
            {f.path}
            {f.covered ? <Badge tone="ok"><Check size={12} aria-hidden /> Covered by your approval</Badge> : <Badge tone="neutral"><X size={12} aria-hidden /> Not covered</Badge>}
          </summary>
          <div className="border-t border-border p-3">{f.path.endsWith('.md') ? <Markdown text={f.text} /> : <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[12.5px] text-text">{f.text}</pre>}</div>
        </details>
      ))}
    </Card>
  );
}
