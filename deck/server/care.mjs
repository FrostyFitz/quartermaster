// The care label: how carefully a task is being shipped, derived only from what the home records for it
// (kind, delivery mode and yolo posture from state/<id>.meta). This is the one place the mapping lives; the UI renders what it returns.
const BY_MODE = {
  'no-mistakes': ['Careful', 'Careful: full automated review, tests and CI run before the PR.'],
  'direct-PR': ['Default', 'Default: the worker opens a PR without the full automated review pipeline.'],
  'local-only': ['Quick', 'Quick: the worker leaves a clean local branch, with no PR and no automated review.'],
};
const RESEARCH = ['Research', 'Research: investigation only, which produces a report and never a PR.'];
const AUTO_MERGE_EXPLAIN = 'Auto-merge: Quartermaster merges this PR itself once it is green and in scope; otherwise you approve every merge.';

/** { level, explain, autoMerge } for a ship or scout task, or null when the records do not say (no guessing). */
export function careOf({ kind, mode, yolo } = {}) {
  const hit = kind === 'scout' ? RESEARCH : kind === 'ship' || !kind ? BY_MODE[mode] : null;
  const autoMerge = yolo === 'on';
  return hit ? { level: hit[0], explain: autoMerge ? `${hit[1]} ${AUTO_MERGE_EXPLAIN}` : hit[1], autoMerge } : null;
}
