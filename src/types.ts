export type Point = [number, number];
export type Kind = "highlight" | "underline" | "box" | "ink";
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
    study: {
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
    };
  }
}
