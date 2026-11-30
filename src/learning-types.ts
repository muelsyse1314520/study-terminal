import type { Source, WebSource } from "./types";
export type Knowledge = {
  title: string;
  kind: "fact" | "explanation" | "extension";
  body: string;
  conditions: string;
  confusions: string;
  sources: string[];
  webSources?: string[];
};
export type Question = {
  type: "single" | "boolean" | "short";
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  kind: "fact" | "extension";
  sources: string[];
  webSources?: string[];
  concepts: string[];
};
export type LearningItem = {
  id: string;
  doc: string;
  job: string;
  kind: "summary" | "exercise";
  revision: number;
  payload: Knowledge | Question;
  disabled: boolean;
  sources: Source[];
  webSources?: WebSource[];
  created: string;
};
export type LearningOptions = {
  start: number;
  end: number;
  title: string;
  extrapolate: boolean;
  search?: boolean;
  includeNotes: boolean;
  count: number;
  types: string[];
  conceptIds: string[];
  instructions?: string;
  searchMode?: "off" | "optional" | "required";
  dependencyJob?: string;
  requestId?: string;
};
export type LearningJob = {
  id: string;
  kind: "summary" | "exercise";
  doc?: string;
  documentName?: string;
  status: string;
  error: string;
  created: string;
  config: { model: string; reasoning: string };
  input: {
    options: LearningOptions;
    sources: Source[];
    webSources?: WebSource[];
    missing: number[];
    batches: string[][];
  };
  state: {
    step: string;
    batch: number;
    raw: string;
    queuedAt?: number;
    searchReports?: Record<
      string,
      { status: string; message: string; attempts: number }
    >;
  };
};
export type Revision = {
  sources: Source[];
  webSources?: WebSource[];
  revision: number;
  payload: Knowledge | Question;
  disabled: boolean;
  created: string;
};
export type PracticeSession = {
  id: string;
  doc: string;
  questions: LearningItem[];
  answers: Record<
    string,
    {
      value: string;
      submitted: boolean;
      graded: boolean;
      correct: boolean | null;
      assessment?: {
        status: "pending" | "complete" | "failed" | "manual";
        model: string;
        score?: number;
        correct?: boolean;
        feedback?: string;
        error?: string;
        override?: boolean;
      };
    }
  >;
  status: string;
  created: string;
};
export type SummarySnapshot = {
  title: string;
  document: string;
  course: string;
  created: string;
  coverage: { title: string; missing: number[] }[];
  items: (Omit<LearningItem, "payload"> & { payload: Knowledge })[];
};
export type LearningAPI = {
  practiceGrade(id: string, question: string): Promise<PracticeSession>;
  practiceOverride(
    id: string,
    question: string,
    correct: boolean,
  ): Promise<PracticeSession>;
  learningExport(
    doc: string,
    ids: string[],
    format: "pdf" | "md",
  ): Promise<boolean>;
  exportRead(token: string): Promise<SummarySnapshot>;
  exportReady(token: string, error?: string): Promise<void>;
  learningCreate(
    doc: string,
    kind: "summary" | "exercise",
    options: LearningOptions,
  ): Promise<LearningJob>;
  learningJobs(doc: string): Promise<LearningJob[]>;
  learningQueue(): Promise<LearningJob[]>;
  learningCancel(id: string): Promise<LearningJob>;
  learningCourseOnly(id: string): Promise<LearningJob>;
  learningReauthorize(id: string): Promise<LearningJob>;
  learningResume(id: string): Promise<LearningJob>;
  learningPause(id: string): Promise<void>;
  learningItems(
    doc: string,
    kind: "summary" | "exercise",
  ): Promise<LearningItem[]>;
  learningEdit(
    id: string,
    revision: number,
    payload: Knowledge | Question,
    disabled: boolean,
  ): Promise<LearningItem>;
  learningRevisions(id: string): Promise<Revision[]>;
  practiceStart(doc: string, ids: string[]): Promise<PracticeSession>;
  practiceList(doc: string): Promise<PracticeSession[]>;
  practiceGet(id: string): Promise<PracticeSession>;
  practiceAnswer(
    id: string,
    question: string,
    value: string,
    submit: boolean,
    self?: boolean,
  ): Promise<PracticeSession>;
  practiceRetry(id: string): Promise<PracticeSession>;
};
