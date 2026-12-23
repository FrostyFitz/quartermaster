export interface QueueItem {
  id: string;
  title: string;
  repo: string | null;
  kind: string | null;
  since: string | null;
  blockedBy: string | null;
  blockedReason: string | null;
  holdReason: string | null;
  holdUntil: string | null;
  holdAgeDays: number | null;
  holdOptions: { label: string; answer: string }[];
  specId: string | null;
  /** Set on a decision that backs a review's questions: the review whose questions answer it. */
  review?: string | null;
  excerpt: string | null;
}
export interface WorkerUsage {
  context: number;
  total: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  turns: number;
}
export interface Care {
  level: string;
  explain: string;
  autoMerge: boolean;
}
export interface Worker {
  id: string;
  title: string;
  repo: string | null;
  kind: string | null;
  harness: string | null;
  care: Care | null;
  state: string;
  detail: string | null;
  pr: string | null;
  usage: WorkerUsage | null;
  summary: { why: string | null; happened: string[]; next: string; badge: string; tone: string };
  lastEvent: { state: string | null; note: string | null; at: string | null } | null;
  questions: { key: string | null; summary: string }[];
}
export interface Fleet {
  generated: string;
  home: string;
  stale?: string | null;
  waiting: {
    decisions: QueueItem[];
    questions: { workerId: string; workerTitle: string; key: string | null; summary: string }[];
    prs: { id: string; title: string; repo: string | null; url: string; care: Care | null }[];
    deferred: number;
  };
  workers: Worker[];
  queue: QueueItem[];
}
export interface Note {
  id: string;
  at: string;
  body: string;
  acknowledged: boolean;
  reply: { body: string; at: string } | null;
  request_id?: string | null;
}
export interface Inbox {
  generated: string;
  pending: Note[];
  handled: Note[];
}

export interface RadarRepo {
  repo: string;
  project: string;
  forge?: string;
  forgeName?: string;
  canWrite: boolean;
  labels: RadarLabel[];
  error: string | null;
  fetchedAt: string | null;
}
export interface RadarLabel {
  name: string;
  color: string | null;
}
export interface RadarItem {
  repo: string;
  project: string;
  forge?: string;
  kind: 'issue' | 'pr';
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed' | 'merged';
  author: string | null;
  labels: RadarLabel[];
  comments: number;
  createdAt: string;
  updatedAt: string;
  ready: boolean;
  queued: boolean;
  taskId: string | null;
  task: { id: string; state: 'queued' | 'working' | 'ready' } | null;
  milestone: string | null;
  draft?: boolean;
  review?: string | null;
  mergeable?: string | null;
  checks?: 'pass' | 'fail' | 'pending' | 'none';
  branch?: string;
  base?: string;
  additions?: number;
  deletions?: number;
  files?: number;
}
export interface Radar {
  generated: string;
  repos: RadarRepo[];
  items: RadarItem[];
}
export type TimelineEntry =
  | { type: 'comment'; at: string; who: string | null; body: string }
  | { type: 'review'; at: string; who: string | null; verdict: string; body: string }
  | { type: 'event'; at: string; who: string | null; text: string };
export type Summary = { state: 'none' } | { state: 'asked'; requestedAt?: string } | { state: 'ready'; text: string; at: string; outdated: boolean };
export interface RadarDetail extends RadarItem {
  body: string;
  assignees: string[];
  canWrite: boolean;
  mergeBlocked: string | null;
  timeline: TimelineEntry[];
  summary: Summary;
  head?: string;
  checksIncomplete?: boolean;
  reviewers?: { name: string | null; vote: number; verdict: string; required: boolean; group: boolean }[];
  checkRuns?: { name: string; result: 'pass' | 'fail' | 'pending'; detail: string; url: string | null }[];
  threads?: { resolved: boolean; outdated: boolean; path: string; line: number | null; comments: { at: string; who: string | null; body: string }[] }[];
}

export type Severity = 'high' | 'medium' | 'low';
export type Anchor =
  | { kind: 'lines'; start: number; end: number }
  | { kind: 'finding'; id: string }
  | { kind: 'section'; name: string }
  | { kind: 'general' };
export interface ReviewSummary {
  id: string;
  title: string;
  kind: string;
  project: string | null;
  published: string;
  findings: Record<Severity, number>;
  decisionsOpen: number;
  questions: number;
}
export interface ReviewList {
  items: ReviewSummary[];
  open: number;
}
export interface Finding {
  id: string;
  n: number;
  severity: Severity;
  title: string;
  detail?: string;
  rule: string;
  location?: { kind: 'lines'; start: number; end: number } | { kind: 'spot'; screen: number; x: number; y: number };
}
export interface Decision {
  task: string;
  question: string;
  options: { label: string; answer: string; mode: 'done' | 'release' }[];
  state: 'open' | 'closed' | 'gone' | 'unknown';
  chosen: { label: string; at: string } | null;
}
export interface Question {
  id: string;
  question: string;
  options: { label: string; answer: string; recommended?: boolean }[];
  chosen: { label: string; at: string } | null;
}
export interface Thread {
  id: string;
  at: string;
  anchor: Anchor;
  quote: string;
  question: string;
  reply: { body: string; at: string } | null;
}
export interface ReviewItem {
  id: string;
  title: string;
  kind: string;
  project: string | null;
  published: string;
  summary: string;
  working: string[];
  document: string | null;
  screens: { title: string; url: string }[];
  findings: Finding[];
  decisions: Decision[];
  hold: { task: string; state: Decision['state'] } | null;
  questions: Question[];
  threads: Thread[];
}

export interface Deliverable {
  id: string;
  title: string;
  project: string;
  name: string;
  size: number;
  registered: number;
  missing: boolean;
  preview: 'image' | 'pdf' | 'markdown' | null;
}

export interface BuildFailure {
  job: string | null;
  step: string | null;
  annotations: string[];
  lines: string[];
}
export interface BuildRow {
  repo: string;
  workflow: string;
  state: 'success' | 'failure' | 'running' | 'other' | 'none' | 'error';
  name?: string;
  result?: string;
  at?: string;
  title?: string;
  branch?: string;
  event?: string;
  actor?: string | null;
  url?: string;
  previous?: { result: string | null; url: string } | null;
  failure?: BuildFailure | null;
  error?: string;
}
export interface Builds {
  generatedAt: string;
  source: 'config' | 'default';
  rows: BuildRow[];
  unwatched: { repo: string; workflow: string }[];
}

export type SpecState = 'draft' | 'awaiting' | 'approved';
// The unit tests have their own approval, after the spec's: na (the spec says tests do not apply), none (not recorded yet),
// draft (recorded, not yet put to the captain), awaiting, approved.
export type TestsState = 'na' | 'none' | 'draft' | 'awaiting' | 'approved';
export interface SpecSummary {
  id: string;
  title: string;
  project: string | null;
  issue: string | null;
  decision: string | null;
  queued: boolean; // started in the deck; no worker has taken it over yet
  state: SpecState;
  tests: { state: TestsState };
  rev: string;
  updated: string | null;
}
export interface SpecList {
  items: SpecSummary[];
  open: number;
  projects: string[];
  specRepos: Record<string, string>; // the projects whose specs are reviewed in a GitHub repository, and which one
}
export interface ReviewComment {
  author: string | null;
  body: string;
  at: string;
}
// One conversation on the spec's review pull request: on a line of spec.md or testing.md, pinned to a drawing, or on the spec as a whole.
export interface ReviewThread {
  id: string;
  kind: 'line' | 'diagram' | 'general';
  file?: 'spec.md' | 'testing.md';
  line?: number;
  quote?: string; // the line's current text
  diagram?: string;
  resolved: boolean;
  outdated?: boolean;
  comments: ReviewComment[];
}
export interface TeamReviewer {
  who: string;
  verdict: 'approved' | 'requested changes';
  at: string;
}
export interface SpecReview {
  state: 'none' | 'open' | 'merged' | 'closed' | 'unavailable'; // none: a repository is set but no pull request is open yet
  repo: string;
  url: string | null;
  error?: string;
  sync: { state: 'pending' | 'synced' | 'failed'; error: string | null }; // the owner's edits reaching the pull request
  threads: ReviewThread[];
  reviewers: TeamReviewer[]; // each other reviewer's latest standing review
}
export interface SpecDiagram {
  id: string; // the file name <id>.excalidraw; architecture and program are required, canvas is the older Sketch
  title: string;
  required: boolean; // cannot be removed
  content: string;
  hash: string;
}
export interface SpecCritique {
  state: 'none' | 'requested' | 'in-progress' | 'ready';
  requested: string | null;
  findings: string; // markdown written by the critic
  written: string | null;
  stale: boolean; // the spec changed since the critique was asked about
}
// The independent test review and conformance review (docs/specs.md "Reviews"); source says where the switch was set.
export interface ReviewSwitch {
  effective: 'on' | 'off';
  source: 'default' | 'config/test-review' | 'config/conformance-review' | string; // "project <name>" or "spec" too
}
export interface SpecTestReview extends ReviewSwitch {
  state: 'none' | 'working' | 'ready' | 'stale' | 'unreviewed' | 'off';
  reason: string | null;
  summary: string; // the reviewer's summary: everything above its criterion-to-test table
  full: string; // the whole report
}
export interface SpecConformance extends ReviewSwitch {
  state: 'none' | 'working' | 'reviewed' | 'unreviewed';
  reason: string | null;
  head: string | null;
  openHigh: string[]; // items that still block the worker's done
  items: number;
  report: string; // conformance-review.md
}
export interface SpecItem extends SpecSummary {
  review: SpecReview | null; // null: this spec stays local
  testReview: SpecTestReview | null; // null: the review state could not be read
  reviewError: string | null; // why it could not be read
  conformance: SpecConformance | null;
  critique: SpecCritique;
  files: { spec: { content: string; hash: string }; testing: { content: string; hash: string } };
  tool: SpecTool | null; // an external spec tool's adopted files, read-only; null for the built-in format
  tests: {
    state: TestsState;
    decision: string | null;
    files: string[]; // the recorded, locked test files
    amendments: { at: string; why: string }[]; // approved tests the captain agreed to change
    report: { content: string; hash: string }; // the worker's list of tests and what each proves
    rev: string;
  };
  diagrams: SpecDiagram[]; // in page order
  layout: { hash: string; order: string[] }; // diagrams.json as read; a rename or reorder names its hash
  legacy: { name: string; content: string }[]; // older Mermaid diagrams, read-only
}

/** The files an external spec tool wrote, as adopted for the owner's approval (docs/specs.md "External spec tools"). */
export interface SpecTool {
  name: string;
  files: { path: string; covered: boolean; text: string }[];
  summary: string; // markdown from the tool's declared summary command, or ''
  proof: { step: string; status: string; at: string }[] | null; // null: the tool declares no proof
  proofRequired?: boolean;
  toolError: string | null; // the declaration or its summary could not be read; names the file
}

/** What the deck's merge action returns: `notified` is false, with a warning, when Quartermaster could not be told. */
export type MergeOutcome = { ok: true; notified: boolean; warning?: string };

// The Team reviews page: teammates' open spec pull requests, and one pull request's read view.
export interface TeamItem {
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string | null;
  project: string | null;
  updatedAt: string;
  reviewers: TeamReviewer[];
}
export interface TeamList {
  enabled: boolean;
  repos: string[];
  viewer: string | null;
  items: TeamItem[];
  message?: string; // why the page is empty: no spec repository
  error?: string; // gh signed out
  errors?: string[]; // a repository GitHub could not be asked about
}
export interface TeamView {
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string | null;
  state: 'open' | 'merged' | 'closed';
  project: string | null;
  viewer: string;
  files: { spec: { content: string }; testing: { content: string }; report: { content: string } | null; tool: { path: string; content: string }[] };
  drawings: { id: string; title: string; svg: string }[];
  reviewers: TeamReviewer[];
  myReview: TeamReviewer['verdict'] | null;
  review: { state: 'open' | 'merged' | 'closed'; threads: ReviewThread[] };
}
