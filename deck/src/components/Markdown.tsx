// The one place the deck renders authored GitHub-flavoured markdown (Radar bodies,
// comments, review threads and the summary). Raw HTML is never rendered, and
// react-markdown's default URL transform drops javascript: and other unsafe schemes.
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export const Markdown = ({ text }: { text: string }) => (
  <div className="qm-md break-words text-[13.5px] leading-relaxed text-text">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{ a: ({ node: _n, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" /> }}
    >
      {text}
    </ReactMarkdown>
  </div>
);
