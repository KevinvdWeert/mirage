import { createHash } from "node:crypto";

/** Hashes for the inline scripts of a page, which may run while others may not. */
export function scriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, script = ""]) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`);
}

export const pagePolicy = (scripts: string[]) => `default-src 'self'; script-src ${scripts.join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** Shown instead of the app. `message` is one of our own texts. */
export const noticePage = (message: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, viewport-fit=cover"><title>Mirage</title>
<style>body{display:grid;place-content:center;justify-items:center;gap:20px;min-height:100dvh;margin:0;padding:24px;box-sizing:border-box;background:#0a1215;color:#fff;font:17px/1.5 system-ui,sans-serif;text-align:center}p{margin:0;max-width:32ch}a{padding:12px 24px;border:1px solid #ffffff40;border-radius:24px;color:inherit;text-decoration:none}</style>
<p>${message.replace(/[&<>]/g, "")}</p><a href="/m">Try again</a></html>`;
