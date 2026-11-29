import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Desktop, PageTool } from '@agentsplit/core';
import { callPageToolExpression, listPageTools, cdpEvaluate, withNavigationRetry } from './page-tools.ts';

const run = promisify(execFile);
const DESKTOPCTL = fileURLToPath(new URL('../desktopctl.sh', import.meta.url));

/**
 * A desktop on this machine's own X server: Xvfb display `:display` with its
 * own Chromium and profile, driven by the same desktopctl as a Render Sandbox
 * desktop. Used when the runner itself runs inside a Render Sandbox (the
 * controller), so several desktops share one sandbox and each action is a
 * local process instead of a network round trip.
 */
export class X11Desktop implements Desktop {
  readonly width = 1280;
  readonly height = 800;
  readonly id: string;
  private readonly display: number;

  constructor(display: number) {
    this.display = display;
    this.id = `x11-:${display}`;
  }

  private async ctl(args: string[], timeout = 45_000): Promise<string> {
    try {
      const { stdout } = await run('sh', [DESKTOPCTL, ...args], {
        timeout,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, AGENTSPLIT_DISPLAY: String(this.display) },
      });
      return stdout;
    } catch (err: any) {
      throw new Error(String(err.stderr ?? err).trim());
    }
  }

  async reset(url: string) {
    await this.ctl(['reset', url], 90_000);
  }
  async screenshot() {
    const png = Buffer.from((await this.ctl(['shot'])).trim(), 'base64');
    if (png.subarray(0, 4).toString('hex') !== '89504e47') throw new Error('desktop returned an invalid screenshot');
    return png;
  }
  async click(x: number, y: number, count: 1 | 2 = 1) {
    await this.ctl(['click', String(x), String(y), String(count)]);
  }
  async move(x: number, y: number) {
    await this.ctl(['move', String(x), String(y)]);
  }
  async type(text: string) {
    await this.ctl(['type', text]);
  }
  async key(keysym: string) {
    await this.ctl(['key', keysym]);
  }
  async scroll(x: number, y: number, direction: 'up' | 'down', clicks: number) {
    await this.ctl(['scroll', String(x), String(y), direction, String(clicks)]);
  }
  async pageTools(): Promise<PageTool[]> {
    return listPageTools((expr) => cdpEvaluate(9200 + this.display, expr)) as Promise<PageTool[]>;
  }
  async callPageTool(name: string, args: Record<string, unknown>): Promise<string> {
    return withNavigationRetry(async () => String(await cdpEvaluate(9200 + this.display, callPageToolExpression(name, args))));
  }
  async close() {
    await run('sh', ['-c', `pkill -f "chromium.*/tmp/agentsplit-${this.display}/profile"; pkill -f "Xvfb :${this.display} "; true`]).catch(
      () => {},
    );
  }
}
