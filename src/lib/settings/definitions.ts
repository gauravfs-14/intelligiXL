/** Client-safe list of settings editable on the Settings page. Each key is
 * also the environment variable that overrides it. */

export type SettingKey =
  | "TYPESAFE_API_KEY"
  | "LAYA_BASE_URL"
  | "LAYA_API_KEY"
  | "KEV_0_8B_BASE_URL"
  | "KEV_4B_BASE_URL"
  | "KEV_9B_BASE_URL"
  | "KEV_27B_BASE_URL"
  | "KEV_API_KEY";

export type ProviderGroup = "typesafe" | "laya" | "kev";

export interface SettingDefinition {
  key: SettingKey;
  label: string;
  description: string;
  secret: boolean;
  placeholder: string;
  group: ProviderGroup;
  /** Validated as an http(s) URL on save. */
  url?: boolean;
}

export const SETTING_DEFINITIONS: SettingDefinition[] = [
  {
    key: "TYPESAFE_API_KEY",
    label: "API key",
    description: "Used for every Jev request. Create one at console.typesafe.ai.",
    secret: true,
    placeholder: "Paste your TypeSafe API key",
    group: "typesafe",
  },
  {
    key: "LAYA_BASE_URL",
    label: "Server URL",
    description: "Base URL of a running laya-serve, without /v1/systemone.",
    secret: false,
    placeholder: "http://localhost:8000",
    group: "laya",
    url: true,
  },
  {
    key: "LAYA_API_KEY",
    label: "API key (optional)",
    description: "Only if laya-serve was started with LAYA_API_KEY.",
    secret: true,
    placeholder: "Leave empty for an unauthenticated server",
    group: "laya",
  },
  ...(
    [
      ["KEV_0_8B_BASE_URL", "0.8B", 8009],
      ["KEV_4B_BASE_URL", "4B", 8010],
      ["KEV_9B_BASE_URL", "9B", 8011],
      ["KEV_27B_BASE_URL", "27B", 8012],
    ] as const
  ).map(
    ([key, size, port]): SettingDefinition => ({
      key,
      label: `Kev-${size} server URL`,
      description: `A kev.serve running jaredpalmer/kev-${size.toLowerCase()}. Each size is its own server.`,
      secret: false,
      placeholder: `http://localhost:${port}`,
      group: "kev",
      url: true,
    }),
  ),
  {
    key: "KEV_API_KEY",
    label: "API key (optional)",
    description: "Only if your Kev servers were started with KEV_API_KEY. Shared by every size.",
    secret: true,
    placeholder: "Leave empty for an open server",
    group: "kev",
  },
];

export const SETTING_KEYS = SETTING_DEFINITIONS.map((d) => d.key);

/** What the API returns per setting. Secret values are never included —
 * only a masked hint. */
export interface SettingState {
  key: SettingKey;
  source: "env" | "db" | "unset";
  /** Non-secret values only. */
  value: string | null;
  /** Secret values: e.g. "••••3f9a". */
  hint: string | null;
  /** Stored but can't be decrypted (APP_SECRET / .data/app-secret changed). */
  unreadable?: boolean;
}

export interface ConnectionStatus {
  provider: ProviderGroup;
  ok: boolean;
  message: string;
  /** Per-model results, for providers with one endpoint per model (Kev). */
  models?: { id: string; name: string; ok: boolean; message: string }[];
}
