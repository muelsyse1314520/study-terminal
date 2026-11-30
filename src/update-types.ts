export type UpdateState = {
  currentVersion: string;
  supported: boolean;
  phase:
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "downloading"
    | "cancelling"
    | "downloaded"
    | "installing"
    | "installFailed"
    | "error";
  release: {
    version: string;
    notes: string;
    date: string;
    ready: boolean;
    warning?: string;
  } | null;
  progress: {
    percent: number;
    total: number;
    transferred: number;
    bytesPerSecond: number;
  } | null;
  error: string;
  checkedAt: string | null;
  nextCheckAt?: number;
};
export type UpdateAPI = {
  updateStatus(): Promise<UpdateState>;
  updateCheck(): Promise<UpdateState>;
  updateDownload(): Promise<UpdateState>;
  updateCancel(): Promise<UpdateState>;
  updateInstall(confirmed: boolean): Promise<UpdateState>;
};
