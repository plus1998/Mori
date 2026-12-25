export const DISPLAY_RESTORE_ACCELERATOR = "CommandOrControl+Shift+L";

export type DisplayDimmingMethod = "backlight" | "software";

export interface DisplayControlMonitor {
  id: number;
  key: string;
  name: string;
  internal: boolean;
  method?: DisplayDimmingMethod;
  status: "ready" | "dimmed" | "disabled" | "unsupported" | "restorePending";
  error?: string;
}

export interface DisplayControlState {
  preventAutoLock: boolean;
  dimmed: boolean;
  brightnessAvailable: boolean;
  powerControlAvailable?: boolean;
  displays: DisplayControlMonitor[];
  pendingRestores: number;
  brightnessError?: string;
  error?: string;
}

export type DisplayControlChange =
  | { control: "preventAutoLock"; enabled: boolean }
  | { control: "dimmed"; enabled: boolean }
  | { control: "displayPower"; displayKey: string; enabled: boolean };
