import { useState } from "react";

// Interface-only preferences; never stored with learning content or backups.
export function useLocalFlag(key: string, initial = false) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === "true" ? true : saved === "false" ? false : initial;
    } catch {
      return initial;
    }
  });
  const save = (next: boolean) => {
    setValue(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {
      /* Keep the session preference if storage is unavailable. */
    }
  };
  return [value, save] as const;
}
