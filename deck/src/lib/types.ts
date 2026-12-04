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
  excerpt: string | null;
}
export interface Worker {
  id: string;
  title: string;
  repo: string | null;
  kind: string | null;
  harness: string | null;
  state: string;
  detail: string | null;
  pr: string | null;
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
    prs: { id: string; title: string; repo: string | null; url: string }[];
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
}
export interface Inbox {
  generated: string;
  pending: Note[];
  handled: Note[];
}
