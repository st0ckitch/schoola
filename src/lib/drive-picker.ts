"use client";

// Google's own file picker, opened in the browser. Each person signs in with their own Google
// account the first time, so they see exactly the Drive they normally see, shared drives included.
// The platform is granted access only to the files they pick.
import { api } from "./client";

export interface PickerConfig {
  ready: boolean;
  client_id: string | null;
  api_key: string | null;
  app_id: string | null;
  origin: string;
  missing: string[];
}

export interface PickedFile {
  id: string;
  name: string;
  mimeType: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type GoogleGlobal = any;
const w = () => window as unknown as { google?: GoogleGlobal; gapi?: GoogleGlobal };

const SIGN_IN_SCRIPT = "https://accounts.google.com/gsi/client";
const PICKER_SCRIPT = "https://apis.google.com/js/api.js";
const SCOPE = "https://www.googleapis.com/auth/drive.file";

const scripts = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let loading = scripts.get(src);
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = src;
      tag.async = true;
      tag.onload = () => resolve();
      tag.onerror = () => {
        scripts.delete(src);
        reject(new Error("Google's picker could not be loaded. Check the connection and try again."));
      };
      document.head.appendChild(tag);
    });
    scripts.set(src, loading);
  }
  return loading;
}

let pickerLibrary: Promise<void> | null = null;

/** Loads Google's scripts ahead of time, so the sign-in window can open straight from a click. */
export function preparePicker(): Promise<void> {
  pickerLibrary ??= Promise.all([loadScript(SIGN_IN_SCRIPT), loadScript(PICKER_SCRIPT)])
    .then(() => new Promise<void>((resolve) => w().gapi.load("picker", { callback: () => resolve() })))
    .catch((error) => {
      pickerLibrary = null;
      throw error;
    });
  return pickerLibrary;
}

export const pickerLoaded = () => !!w().google?.accounts?.oauth2 && !!w().google?.picker;

let config: Promise<PickerConfig> | null = null;
export function pickerConfig(fresh = false): Promise<PickerConfig> {
  if (fresh || !config)
    config = api<PickerConfig>("drive/picker").catch((error) => {
      config = null;
      throw error;
    });
  return config;
}

// The person's Google sign-in for the picker lasts about an hour.
let session: { token: string; expires: number; client: string } | null = null;

function requestToken(clientId: string): Promise<string> {
  if (session && session.client === clientId && session.expires > Date.now() + 120_000) return Promise.resolve(session.token);
  return new Promise<string>((resolve, reject) => {
    const client = w().google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (response: { access_token?: string; expires_in?: number; error?: string; error_description?: string }) => {
        if (!response?.access_token) return reject(new Error(response?.error === "access_denied" ? "The Google sign-in was cancelled." : `Google did not sign you in${response?.error_description ? `: ${response.error_description}` : "."}`));
        session = {
          token: response.access_token,
          expires: Date.now() + (response.expires_in ?? 3600) * 1000,
          client: clientId,
        };
        resolve(response.access_token);
      },
      error_callback: (error: { type?: string; message?: string }) => {
        reject(
          new Error(
            error?.type === "popup_closed"
              ? "The Google sign-in window was closed."
              : error?.type === "popup_failed_to_open"
                ? "The browser blocked Google's sign-in window. Allow pop-ups for this site and try again."
                : `Google did not sign you in${error?.message ? `: ${error.message}` : "."}`,
          ),
        );
      },
    });
    // Must run in the same click, or the browser blocks the sign-in window.
    client.requestAccessToken({ prompt: session ? "" : undefined });
  });
}

/**
 * Opens Google's picker for photos (and videos when asked). Call it straight from a click, after
 * preparePicker() has finished. Resolves with the chosen files and the token they can be read
 * with, or null when the person closes the picker.
 */
export function pickFromDrive(settings: PickerConfig, options: { max: number; videos?: boolean }): Promise<{ token: string; files: PickedFile[] } | null> {
  if (!settings.ready || !settings.client_id || !settings.api_key || !settings.app_id) return Promise.reject(new Error("Picking from Google Drive is not set up yet. An admin can switch it on in Settings → Google Drive."));
  if (!pickerLoaded()) return Promise.reject(new Error("Google's picker is still loading. Try again in a moment."));
  return requestToken(settings.client_id).then(
    (token) =>
      new Promise((resolve) => {
        const picker = w().google.picker;
        const kind = options.videos ? picker.ViewId.DOCS_IMAGES_AND_VIDEOS : picker.ViewId.DOCS_IMAGES;
        const mine = new picker.DocsView(kind).setIncludeFolders(true).setSelectFolderEnabled(false).setMode(picker.DocsViewMode.GRID);
        const drives = new picker.DocsView(kind).setEnableDrives(true).setIncludeFolders(true).setSelectFolderEnabled(false).setMode(picker.DocsViewMode.GRID);
        const builder = new picker.PickerBuilder()
          .setOAuthToken(token)
          .setDeveloperKey(settings.api_key)
          .setAppId(settings.app_id)
          .setTitle(options.videos ? "Choose photos or videos" : "Choose photos")
          .addView(mine)
          .addView(drives)
          .enableFeature(picker.Feature.SUPPORT_DRIVES)
          .setCallback((data: Record<string, any>) => {
            const action = data[picker.Response.ACTION] ?? data.action;
            if (action === picker.Action.PICKED) {
              const docs = (data[picker.Response.DOCUMENTS] ?? data.docs ?? []) as Record<string, any>[];
              resolve({
                token,
                files: docs.map((doc) => ({
                  id: String(doc[picker.Document.ID] ?? doc.id),
                  name: String(doc[picker.Document.NAME] ?? doc.name ?? "photo.jpg"),
                  mimeType: String(doc[picker.Document.MIME_TYPE] ?? doc.mimeType ?? ""),
                })),
              });
            } else if (action === picker.Action.CANCEL) resolve(null);
          });
        if (options.max > 1) builder.enableFeature(picker.Feature.MULTISELECT_ENABLED).setMaxItems(options.max);
        builder.build().setVisible(true);
      }),
  );
}
