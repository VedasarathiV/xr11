// Web links: opened in the user's browser (a new tab in the browser preview).

import { inTauri } from "./api";

/** Project home. Point this at your own xr11 repository or site. */
export const REPO_URL = "https://github.com/VedasarathiV/xr11";

export async function openUrl(url: string) {
  if (inTauri) {
    const opener = await import("@tauri-apps/plugin-opener");
    await opener.openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}
