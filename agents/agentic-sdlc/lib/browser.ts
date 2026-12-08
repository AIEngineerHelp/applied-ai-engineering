// One shared Chromium for the browser-based agents (accessibility, performance, security probe).
// Uses Playwright's Chromium, or a local Chrome when CHROME_PATH is set.
import { chromium, type Browser } from "playwright";

// A promise, not a Browser, so checks that start at the same moment share one launch.
let launching: Promise<Browser> | null = null;

export async function getBrowser(): Promise<Browser> {
  if (launching) {
    const browser = await launching;
    if (browser.isConnected()) return browser;
  }
  launching = chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  return launching;
}

export async function closeBrowser(): Promise<void> {
  const current = launching;
  launching = null;
  if (current) await (await current).close();
}
