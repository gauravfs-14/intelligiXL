import { ApiError } from "@/lib/api/respond";

/** A server base URL: http(s), no trailing slash, no /v1/systemone suffix. */
export function normalizeServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ApiError(422, "Enter a full URL, e.g. http://localhost:8009.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ApiError(422, "The URL must start with http:// or https://.");
  return url.toString().replace(/\/+$/, "").replace(/\/v1\/systemone$/, "");
}
