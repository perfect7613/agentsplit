import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Desktop } from '@agentsplit/core';

const run = promisify(execFile);
const DESKTOPCTL = fileURLToPath(new URL('../desktopctl.sh', import.meta.url));
const REMOTE_CTL = '/tmp/agentsplit-desktopctl';

export interface RenderSandboxOptions {
  /** Snapshot built by `agentsplit desktop:build` (Xvfb, Chromium, xdotool, ImageMagick). */
  snapshot: string;
  plan?: string;
  /** Hard lifetime; the sandbox terminates even if the runner dies. */
  lifetimeSeconds?: number;
  /** Hosts the browser may reach over HTTPS. Everything else is blocked. */
  allowHosts: string[];
  name?: string;
  renderBin?: string;
}

/**
 * A desktop in a Render Sandbox: Xvfb + Chromium in kiosk mode. Each method is
 * one `render sandboxes exec` of desktopctl, the only program the agent's
 * actions ever reach. Egress is an allow-list of the app under test, so the
 * browser cannot wander off to the open web.
 */
export class RenderSandboxDesktop implements Desktop {
  readonly width = 1280;
  readonly height = 800;
  readonly id: string;
  private readonly bin: string;

  private constructor(id: string, bin: string) {
    this.id = id;
    this.bin = bin;
  }

  static async create(opts: RenderSandboxOptions): Promise<RenderSandboxDesktop> {
    const bin = opts.renderBin ?? 'render';
    const args = [
      'sandboxes',
      'create',
      '--from',
      opts.snapshot,
      '--plan',
      opts.plan ?? '1c-2g',
      '--timeout',
      String(opts.lifetimeSeconds ?? 4 * 3600),
      '--idle-timeout',
      '900',
      '--name',
      opts.name ?? 'agentsplit-desktop',
      '--wait',
      '--confirm',
      '-o',
      'json',
      ...opts.allowHosts.flatMap((h) => ['--allow-egress-https', h]),
    ];
    const { stdout } = await run(bin, args, { timeout: 180_000 });
    const parsed = JSON.parse(stdout);
    const id = (parsed.data ?? parsed).id as string;
    const desktop = new RenderSandboxDesktop(id, bin);
    await run(bin, ['sandboxes', 'copy', DESKTOPCTL, `${id}:${REMOTE_CTL}`], { timeout: 60_000 });
    return desktop;
  }

  /** Attach to a sandbox that already exists (e.g. to debug one by hand). */
  static attach(id: string, renderBin = 'render') {
    return new RenderSandboxDesktop(id, renderBin);
  }

  private async ctl(args: string[], timeout = 45_000): Promise<string> {
    let last: unknown;
    // Transport hiccups are retried; desktopctl itself rejects bad input with exit 2.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { stdout } = await run(this.bin, ['sandboxes', 'exec', this.id, '--', 'sh', REMOTE_CTL, ...args], {
          timeout,
          maxBuffer: 32 * 1024 * 1024,
        });
        return stdout;
      } catch (err: any) {
        last = err;
        if (String(err.stderr ?? '').match(/outside screen|not allowed|bad |must be/)) throw new Error(err.stderr.trim());
        if (args[0] !== 'shot' && args[0] !== 'reset') throw err; // never replay an action
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
    throw last;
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
  async close() {
    await run(this.bin, ['sandboxes', 'stop', this.id, '--confirm'], { timeout: 60_000 }).catch(() => {});
  }
}

/** Build the reusable desktop snapshot once per workspace. */
export async function buildDesktopSnapshot(name: string, renderBin = 'render', log = console.log): Promise<string> {
  const install = fileURLToPath(new URL('../install.sh', import.meta.url));
  const { stdout } = await run(
    renderBin,
    ['sandboxes', 'create', '--name', `${name}-build`, '--plan', '1c-2g', '--timeout', '3600', '--wait', '--confirm', '-o', 'json'],
    { timeout: 180_000 },
  );
  const id = (JSON.parse(stdout).data ?? JSON.parse(stdout)).id;
  log(`build sandbox ${id}`);
  try {
    await run(renderBin, ['sandboxes', 'copy', install, `${id}:/tmp/agentsplit-install.sh`]);
    log('installing Xvfb, Chromium, xdotool, ImageMagick…');
    await run(renderBin, ['sandboxes', 'exec', id, '--', 'sh', '/tmp/agentsplit-install.sh'], {
      timeout: 900_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    const snap = await run(
      renderBin,
      ['sandboxes', 'snapshots', 'create', id, '--kind', 'filesystem', '--name', name, '--wait', '--confirm', '-o', 'json'],
      { timeout: 600_000 },
    );
    const snapId = (JSON.parse(snap.stdout).data ?? JSON.parse(snap.stdout)).id;
    log(`snapshot ${name} (${snapId}) ready`);
    return snapId;
  } finally {
    await run(renderBin, ['sandboxes', 'stop', id, '--confirm']).catch(() => {});
  }
}
