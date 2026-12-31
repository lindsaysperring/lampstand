// Core domain types shared by the app, repositories and tests.

export type Category = 'bible' | 'sop';
export type DayStatus = 'none' | 'partial' | 'complete';

export interface PlanIssue {
  code: string;
  detail: string;
}

export interface PlanBook {
  code: string;
  name: string;
}

export interface PlanDay {
  day: number;
  bible_raw: string;
  sop_raw: string;
  bible_ref: string;
  sop_ref: string;
  issues: PlanIssue[];
}

export interface PlanSection {
  section: number;
  title: string;
  books: PlanBook[];
  days: PlanDay[];
}

export interface PlanData {
  schemaVersion: number;
  planFingerprint: string;
  sections: PlanSection[];
}

export interface PlanDayRow {
  section: number;
  day: number;
  bible_raw: string;
  sop_raw: string;
}

export interface PlanSectionRow {
  number: number;
  title: string;
  books_json: string;
}

export interface PlanSectionInfo {
  number: number;
  title: string;
  books: PlanBook[];
}

export interface DayWithStatus extends PlanDayRow {
  status: DayStatus;
}

export interface ProgressState {
  bible_done_at: string | null;
  sop_done_at: string | null;
}

export interface ProgressRow extends ProgressState {
  section: number;
  day: number;
  day_completed_at: string | null;
  updated_at: string;
}

export interface ProgressEvent {
  id: number;
  section: number;
  day: number;
  category: Category;
  action: 'check' | 'uncheck';
  at: string;
}

export interface SectionCounts {
  section: number;
  total: number;
  complete: number;
  partial: number;
  notStarted: number;
}

export interface CompletedDay {
  section: number;
  day: number;
  day_completed_at: string;
}
