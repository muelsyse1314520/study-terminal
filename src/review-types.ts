import type { Anchor } from "./types";
import type { LearningItem, PracticeSession } from "./learning-types";
export type ReviewFilter = {
  doc?: string;
  course?: string;
  available?: boolean;
  extra?: boolean;
  status?: string;
  query?: string;
};
export type ReviewSettings = {
  dailyLimit: number;
  newLimit: number;
  autoWrong: boolean;
  timezone: string;
};
export type ReviewCard = {
  id: string;
  item: string;
  doc: string;
  kind: "summary" | "exercise";
  revision: number;
  cycle: number;
  snapshot: LearningItem;
  prompt: string;
  state: null | {
    reps: number;
    dueAt: string;
    lastReviewAt: string;
    state: number;
  };
  due: string;
  reinforce: string | null;
  paused: string[];
  origin: "manual" | "auto";
  version: number;
  created: string;
  updated: string;
};
export type ReviewAnswer = PracticeSession["answers"][string] & {
  revealed: boolean;
  assisted?: boolean;
  skipped?: boolean;
  rating?: number;
  event?: string;
};
export type ReviewRun = {
  id: string;
  cards: ReviewCard[];
  answers: Record<string, ReviewAnswer>;
  status: "active" | "complete" | "ended";
  current: number;
  created: string;
  updated: string;
};
export type ReviewOverview = {
  settings: ReviewSettings;
  dueCount: number;
  newCount: number;
  laterCount: number;
  completed: number;
  newCompleted: number;
  activeSession: string | null;
  questions: number;
  recent: Record<string, number>;
};
export type WrongItem = {
  currentRevision: number;
  currentDisabled: boolean;
  item: string;
  revision: number;
  doc: string;
  correct: boolean;
  wrongCount: number;
  snapshot: LearningItem;
  card: string | null;
  latest: { ordered: string; legacy: number };
  attempts: {
    origin: string;
    session: string;
    correct: number;
    ordered: string;
  }[];
};
export type ReviewEvent = {
  id: string;
  session: string;
  card: string;
  kind: "rate" | "undo";
  rating: number | null;
  before: ReviewCard;
  after: ReviewCard;
  created: string;
  reversed: string | null;
};
export type QuestionSource = {
  kind: "free" | "selection" | "note" | "turn" | "item";
  id?: string | null;
  revision?: number;
  doc?: string | null;
  anchor?: Anchor | null;
  excerpt?: string;
};
export type StudyQuestion = {
  id: string;
  title: string;
  body: string;
  resolution: string;
  status: "open" | "resolved" | "archived";
  source: QuestionSource;
  version: number;
  created: string;
  updated: string;
};
export type QuestionDraft = Partial<StudyQuestion> & {
  title: string;
  source: QuestionSource;
};
export type StudyLocation = (
  doc: string,
  anchor?: Anchor,
  text?: string,
) => void;
export type ReviewAPI = {
  reviewSettings(patch?: Partial<ReviewSettings>): Promise<ReviewSettings>;
  reviewOverview(filter?: ReviewFilter): Promise<ReviewOverview>;
  reviewCards(filter?: ReviewFilter): Promise<ReviewCard[]>;
  reviewWrong(filter?: ReviewFilter): Promise<WrongItem[]>;
  reviewHistory(filter?: ReviewFilter): Promise<ReviewEvent[]>;
  reviewEnroll(item: string): Promise<ReviewCard>;
  reviewChange(
    id: string,
    action: "pause" | "resume" | "restart" | "adopt" | "prompt",
    version: number,
    prompt?: string,
  ): Promise<ReviewCard>;
  reviewStart(filter?: ReviewFilter): Promise<ReviewRun>;
  reviewGet(id: string): Promise<ReviewRun>;
  reviewAnswer(
    id: string,
    card: string,
    value: string,
    submit: boolean,
  ): Promise<ReviewRun>;
  reviewReveal(id: string, card: string): Promise<ReviewRun>;
  reviewPosition(id: string, index: number): Promise<ReviewRun>;
  reviewPreview(id: string, card: string): Promise<Record<number, string>>;
  reviewRate(
    id: string,
    card: string,
    rating: number,
    operation: string,
    version: number,
  ): Promise<ReviewRun>;
  reviewUndo(id: string): Promise<ReviewRun>;
  reviewSkip(id: string, card: string): Promise<ReviewRun>;
  reviewEnd(id: string): Promise<ReviewRun>;
  reviewGrade(id: string, card: string): Promise<ReviewRun>;
  reviewOverride(
    id: string,
    card: string,
    correct: boolean,
  ): Promise<ReviewRun>;
  questionList(filter?: ReviewFilter): Promise<StudyQuestion[]>;
  questionGet(id: string): Promise<StudyQuestion>;
  questionSave(input: QuestionDraft): Promise<StudyQuestion>;
};
