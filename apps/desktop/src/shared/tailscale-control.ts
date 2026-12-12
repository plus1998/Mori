export type TailscaleAction = "start" | "configure" | "stop" | "status" | "pair" | "cancel" | "revoke";

export interface TailscaleSnapshot {
  enabled: boolean;
  listening: boolean;
  connected: number;
  manualAddress?: string;
  endpoint?: { host: string; dns?: string; port: number };
  devices: { id: string; name: string; online: boolean; pairedAt: number }[];
  error?: string;
  invitation?: { id: string; qr: string };
  pending?: string;
  claimed?: string;
}
