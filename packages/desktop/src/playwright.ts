import { chromium, type Browser, type Page } from 'playwright';
import type { Desktop, PageTool } from '@agentsplit/core';
import { callPageToolExpression, listPageTools, withNavigationRetry } from './page-tools.ts';

/**
 * Local headless Chromium with the same 1280x800 screen and the same action
 * semantics as the Render desktop. For development, tests and dry runs; the
 * scored experiments use X11Desktop on the Render controller.
 */
export class PlaywrightDesktop implements Desktop {
  readonly width = 1280;
  readonly height = 800;
  readonly id: string;
  private browser: Browser | null = null;
  private page: Page | null = null;

  constructor(id = `local-${process.pid}`) {
    this.id = id;
  }

  async reset(url: string) {
    await this.close();
    this.browser = await chromium.launch();
    const context = await this.browser.newContext({ viewport: { width: this.width, height: this.height }, deviceScaleFactor: 1 });
    this.page = await context.newPage();
    await this.page.goto(url, { waitUntil: 'load' });
  }

  private get p(): Page {
    if (!this.page) throw new Error('desktop not reset');
    return this.page;
  }

  async screenshot() {
    return this.p.screenshot({ type: 'png' });
  }
  async pageTools(): Promise<PageTool[]> {
    return listPageTools((expr) => this.p.evaluate(expr)) as Promise<PageTool[]>;
  }
  async callPageTool(name: string, args: Record<string, unknown>): Promise<string> {
    return withNavigationRetry(async () => String(await this.p.evaluate(callPageToolExpression(name, args))));
  }
  async click(x: number, y: number, count: 1 | 2 = 1) {
    await this.p.mouse.click(x, y, { clickCount: count });
    await this.settle();
  }
  async move(x: number, y: number) {
    await this.p.mouse.move(x, y);
  }
  async type(text: string) {
    await this.p.keyboard.type(text, { delay: 10 });
  }
  async key(keysym: string) {
    const map: Record<string, string> = {
      Return: 'Enter',
      BackSpace: 'Backspace',
      Page_Up: 'PageUp',
      Page_Down: 'PageDown',
      space: 'Space',
      Up: 'ArrowUp',
      Down: 'ArrowDown',
      Left: 'ArrowLeft',
      Right: 'ArrowRight',
      'shift+Tab': 'Shift+Tab',
      'ctrl+a': 'ControlOrMeta+a',
      'ctrl+f': 'ControlOrMeta+f',
    };
    await this.p.keyboard.press(map[keysym] ?? keysym);
    await this.settle();
  }
  async scroll(x: number, y: number, direction: 'up' | 'down', clicks: number) {
    await this.p.mouse.move(x, y);
    await this.p.mouse.wheel(0, (direction === 'down' ? 1 : -1) * clicks * 100);
    await this.settle();
  }
  async close() {
    await this.browser?.close().catch(() => {});
    this.browser = null;
    this.page = null;
  }

  private async settle() {
    await this.p.waitForLoadState('load').catch(() => {});
    await this.p.waitForTimeout(150);
  }
}
