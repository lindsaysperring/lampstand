// Lightweight app state (zustand): selected section track + a revision counter
// bumped after any progress write so mounted screens refresh.
import { create } from 'zustand';

export type SectionNumber = 1 | 2 | 3;

interface AppState {
  activeSection: SectionNumber;
  setActiveSection: (section: SectionNumber) => void;
  progressRevision: number;
  bumpProgressRevision: () => void;
  bibleRevision: number;
  bumpBibleRevision: () => void;
  sopRevision: number;
  bumpSopRevision: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeSection: 1,
  setActiveSection: (section) => set({ activeSection: section }),
  progressRevision: 0,
  bumpProgressRevision: () => set((state) => ({ progressRevision: state.progressRevision + 1 })),
  bibleRevision: 0,
  bumpBibleRevision: () => set((state) => ({ bibleRevision: state.bibleRevision + 1 })),
  sopRevision: 0,
  bumpSopRevision: () => set((state) => ({ sopRevision: state.sopRevision + 1 })),
}));

export const SECTION_LABELS: Record<SectionNumber, string> = {
  1: 'PP',
  2: 'PK',
  3: 'SC·DA·MB·COL',
};
