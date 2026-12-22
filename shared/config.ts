// Neutral defaults for the public template. Nothing here belongs to a particular owner.
export const CATEGORIES = {
  quote: "Xin báo giá",
  renewal: "Gia hạn",
  social: "Social / ads / review",
  action: "Cần xử lý",
  newsletter: "Bản tin, quảng cáo",
  other: "Khác",
} as const;
export type Category = keyof typeof CATEGORIES;

export interface Config {
  owner: string; // how JANET names the owner, e.g. "anh Nam"
  you: string; // second person used in sentences
  me: string; // how JANET refers to itself
  language: string;
  tz: string;
  length: "short" | "medium" | "long";
  order: "answer_first" | "context_first";
  autonomy: 0 | 1;
  quietFrom: string;
  quietTo: string;
  morning: string;
  evening: string;
  nudge: "light" | "normal" | "firm";
  shortcuts: Record<string, string>;
  inference: boolean;
  /** Reads and sorts mail, suggests playbook lines, chases unanswered mail. Off by default. */
  mailScan: boolean;
  /** Sends redacted mail excerpts to the AI. Off until the owner turns it on. */
  aiMail: boolean;
  aiDailyCalls: number;
  modelFast: string;
  modelSmart: string;
  gmailLabels: boolean;
  scanMinutes: number;
  discoverDays: number;
  /** smart: auto renewals go to the ledger only, ones needing action are asked about. always: every renewal is offered as a calendar task. */
  renewalMode: "smart" | "always";
  followupDays: number;
  learnEvery: "week" | "month" | "off";
  retentionDays: number;
}

export const DEFAULTS: Config = {
  owner: "bạn",
  you: "bạn",
  me: "tôi",
  language: "Tiếng Việt",
  tz: "Asia/Ho_Chi_Minh",
  length: "short",
  order: "answer_first",
  autonomy: 0,
  quietFrom: "22:00",
  quietTo: "07:00",
  morning: "08:00",
  evening: "17:30",
  nudge: "normal",
  shortcuts: {},
  inference: true,
  mailScan: false,
  aiMail: false,
  aiDailyCalls: 200,
  modelFast: "gemini-3.5-flash-lite",
  modelSmart: "gemini-3.8-flash",
  gmailLabels: true,
  scanMinutes: 15,
  discoverDays: 90,
  renewalMode: "smart",
  followupDays: 3,
  learnEvery: "off",
  retentionDays: 180,
};
