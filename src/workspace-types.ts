import type { Anchor, Doc } from "./types";
export type Appearance = {
  theme: "auto" | "light" | "dark";
  scene: "desk" | "work" | "focus";
  density: "comfortable" | "compact";
  sidebar: boolean;
  background: "solid" | "gradient" | "image";
  color: string;
  strength: number;
  blur: number;
  position: "center" | "top" | "bottom";
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  imageData: string;
  warning: string;
};
export type AppearancePatch = Partial<
  Omit<Appearance, "imageData" | "warning">
>;
export type WorkspaceDoc = Doc & { tags: string[]; favorite: boolean };
export type LibraryFilter = {
  course: string;
  tag: string;
  favorite: boolean;
  query: string;
  sort: "recent" | "name" | "created";
};
export type SavedView = { id: string; name: string; filter: LibraryFilter };
export type SearchResult = {
  id: string;
  kind: string;
  title: string;
  text: string;
  body: string;
  doc: string | null;
  anchor: Anchor | null;
  documentName: string;
  course: string;
  thread?: string;
  item?: string;
};
export type IndexStatus = {
  epoch: string;
  documents: { doc: string; complete: boolean; error: string }[];
};
export type WorkspaceInfo = {
  directory: string;
  bytes: number;
  lastBackup: string;
  documents: number;
};
export type WorkspaceAPI = {
  workspaceList(): Promise<WorkspaceDoc[]>;
  workspaceOrganize(
    ids: string[],
    patch: {
      course?: string;
      favorite?: boolean;
      addTags?: string[];
      removeTags?: string[];
    },
  ): Promise<WorkspaceDoc[]>;
  workspaceViews(): Promise<SavedView[]>;
  workspaceViewSave(input: {
    id?: string;
    name: string;
    filter: LibraryFilter;
  }): Promise<SavedView>;
  workspaceViewRemove(id: string): Promise<void>;
  workspaceSearch(query: string, kind?: string): Promise<SearchResult[]>;
  workspaceIndexStatus(): Promise<IndexStatus>;
  workspaceIndexPage(
    epoch: string,
    doc: string,
    page: number,
    blocks: { text: string; anchor: Anchor }[],
  ): Promise<void>;
  workspaceIndexDone(epoch: string, doc: string, error: string): Promise<void>;
  workspaceInfo(): Promise<WorkspaceInfo>;
  appearanceGet(): Promise<Appearance>;
  appearanceSave(patch: AppearancePatch): Promise<Appearance>;
  appearanceImport(): Promise<Appearance | null>;
  appearanceReset(): Promise<Appearance>;
};
