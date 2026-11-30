import type { LearningAPI } from "./learning-types";
import type { ReviewAPI } from "./review-types";
import type { WorkspaceAPI } from "./workspace-types";
import type { UpdateAPI } from "./update-types";
export type Point = [number, number];
export type Kind = "highlight" | "underline" | "box" | "ink";
export type Mode = Kind | "read" | "ask-text" | "ask-box";
export type Capability = "text" | "image" | "json";
export type ModelInfo = {
  id: string;
  name: string;
  levels: string[];
  source: string;
  inputModalities: string[];
  reasoningMode?: string;
  levelLabels?: Record<string, string>;
  searchSupported?: boolean;
};
export type ModelPreset = { id: string; name: string; baseURL: string };
export type ModelDraft = {
  adapter?: string;
  baseURL: string;
  key?: string;
  clearKey?: boolean;
};
export const reasoningLabels: Record<string, string> = {
  default: "模型默认",
  enabled: "开启思考",
  none: "关闭思考",
  minimal: "极低 · Minimal",
  low: "低 · Low",
  medium: "中 · Medium",
  high: "高 · High",
  xhigh: "很高 · XHigh",
  max: "最高 · Max",
  ultra: "极高 · Ultra",
};
export type ModelSettings = {
  adapter?: string;
  baseURL: string;
  model: string;
  hasKey: boolean;
  capabilities: Partial<Record<Capability, string>>;
  reasoning: string;
  modelInfo: ModelInfo;
};
export type Source = { id: string; text: string; anchor: Anchor };
export type ModelChoices = {
  settings: ModelSettings;
  revision: string;
  models: ModelInfo[];
  warning: string;
};
export type ChatThread = {
  id: string;
  doc: string;
  anchor: Anchor | null;
  image?: string;
  created: string;
};
export type WebSource = {
  id?: string;
  url: string;
  title: string;
  snippet: string;
  cited: boolean;
};
export type AgentRun = {
  version: number;
  model: string;
  adapter: string;
  parameters: Record<string, unknown>;
  elapsedMs: number;
  search: {
    requested: boolean;
    status: "used" | "off" | "failed" | "not_reported";
  };
  webSources: WebSource[];
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    reasoningTokens?: number;
  };
  reasoningReported: boolean;
};
export type Turn = {
  run?: AgentRun;
  id: string;
  thread: string;
  question: string;
  answer: string;
  sources: Source[];
  citations: Source[];
  invalidCitations: boolean;
  status: string;
  error: string;
  noteId: string | null;
};
export type Preview = {
  id: string;
  threadId: string;
  question: string;
  scope: string;
  sources: Source[];
  messages: unknown[];
  endpoint: string;
  model: string;
  reasoning: string;
  reasoningParameters: Record<string, unknown>;
};
export type Anchor = {
  kind: Kind;
  page: number;
  points: Point[];
  quote: string;
  before?: string;
  after?: string;
  offset?: number;
};
export type Doc = {
  id: string;
  name: string;
  course: string;
  pages: number;
  page: number;
  zoom: number;
  rotation: number;
  lastRead: number;
  created: string;
  sourceHash: string;
  pdfHash: string;
};
export type Note = {
  id: string;
  doc: string;
  anchor: Anchor;
  body: string;
  created: string;
};
export const labels: Record<Kind, string> = {
  highlight: "高亮",
  underline: "下划线",
  box: "框选",
  ink: "圈画",
};
declare global {
  interface Window {
    study: LearningAPI &
      UpdateAPI &
      WorkspaceAPI &
      ReviewAPI & {
        contentDelete(
          kind: "documents" | "items",
          ids: string[],
        ): Promise<{ documents: number; items: number }>;
        list(): Promise<Doc[]>;
        pdf(id: string): Promise<Uint8Array>;
        notes(id: string): Promise<Note[]>;
        annotate(id: string, anchor: Anchor, body: string): Promise<Note>;
        edit(id: string, body: string): Promise<void>;
        remove(id: string): Promise<void>;
        progress(
          id: string,
          page: number,
          zoom: number,
          rotation: number,
        ): Promise<void>;
        original(id: string): Promise<void>;
        import(course: string): Promise<Doc | null>;
        cancel(): Promise<void>;
        backup(): Promise<boolean>;
        restore(): Promise<boolean>;
        modelGet(): Promise<ModelSettings>;
        modelChoices(): Promise<ModelChoices>;
        modelSelect(value: {
          model: string;
          reasoning: string;
          revision: string;
        }): Promise<{ settings: ModelSettings; revision: string }>;
        modelCatalog(): Promise<ModelPreset[]>;
        modelDiscover(value: ModelDraft): Promise<ModelInfo[]>;
        modelDescribe(
          value: ModelDraft & { model: string },
        ): Promise<ModelInfo>;
        openWeb(url: string): Promise<void>;
        modelSave(value: {
          adapter?: string;
          baseURL: string;
          model: string;
          key: string;
          clearKey: boolean;
          reasoning: string;
        }): Promise<ModelSettings>;
        modelTest(
          kind: Capability,
        ): Promise<{ ok: boolean; message: string; settings: ModelSettings }>;
        chatCreate(
          doc: string,
          anchor: Anchor | null,
          image: string,
        ): Promise<ChatThread>;
        chatThreads(doc: string): Promise<ChatThread[]>;
        chatThread(id: string): Promise<ChatThread>;
        chatTurns(id: string): Promise<Turn[]>;
        chatPrepare(
          thread: string,
          question: string,
          scope: string,
          page?: number,
          search?: boolean,
        ): Promise<Preview>;
        chatSend(id: string): Promise<Turn>;
        chatCancel(id: string): Promise<void>;
        chatNote(id: string): Promise<Note>;
      };
  }
}
