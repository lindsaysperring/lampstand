export const SCHEMA_VERSION: number;
export const DAYS_PER_SECTION: number;
export const EXPECTED_COUNTS: Record<number, { bible: number; sop: number }>;
export const SECTION_META: Record<number, { title: string; books: { code: string; name: string }[] }>;
export const SOP_BOOK_CODES: string[];
export const EXPECTED_ISSUE_CODES: Record<string, string[]>;
export const S3_SOURCE_BLANK_DAYS: number[];

export interface PlanIssue {
  code: string;
  detail: string;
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
  books: { code: string; name: string }[];
  days: PlanDay[];
}
export interface PlanData {
  schemaVersion: number;
  planFingerprint: string;
  sections: PlanSection[];
}

export function normalizeRef(raw: string): string;
export function canonicalJson(value: unknown): string;
export function fingerprintSections(sections: PlanSection[]): string;
export function buildPlanData(sourcePlan: unknown, sourceSection2: unknown, sourceSection3Recovery: unknown): PlanData;
export function serializePlan(plan: PlanData): string;
export function validatePlanData(plan: PlanData): {
  fingerprint: string;
  counts: Record<number, { bible: number; sop: number; days: number }>;
  issueDays: { key: string; codes: string[] }[];
  recoveredDays: number[];
};
