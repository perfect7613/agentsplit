import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DriveRequest, Driver, DriverResult, Usage } from '@agentsplit/core';
import { startBridge } from './bridge.ts';
import { TOOLS } from './tools.ts';

const MCP_SERVER = fileURLToPath(new URL('./desktop-mcp.ts', import.meta.url));

/** Codex capabilities that would let the agent act outside the desktop. All off. */
const DISABLED_FEATURES = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'image_generation',
  'view_image',
  'multi_agent',
  'hooks',
  'skill_search',
  'tool_suggest',
  'goals',
  'sleep_tool',
  'tool_search_always_defer_mcp_tools',
];

export interface CodexOptions {
  model: string;
  reasoningEffort?: string;
  /** Path to the codex binary. */
  bin?: string;
}

/** The fixed system framing. The task instruction is appended verbatim. */
export function prompt(instruction: string) {
  return [
    'You are operating a web application on a computer screen for a colleague.',
    'You can see the screen through the `screenshot` tool and act through the other desktop tools',
    '(click, double_click, hover, type_text, press_key, scroll). Start with a screenshot.',
    'Some websites also offer their own tools for agents. If a `website` tool server is available, you may use it as well.',
    'Do the task completely, check the screen to confirm it is done, then stop and reply with a one-line summary.',
    '',
    `Task: ${instruction}`,
  ].join('\n');
}

/**
 * Codex CLI as an AgentSplit driver. Runs on the ChatGPT sign-in already on
 * this machine (`codex login`), so no API key is involved. The agent gets the
 * desktop MCP server and nothing else: shell, web search, apps, plugins and
 * Codex's own browser and computer-use tools are disabled, and it runs in an
 * empty read-only temp directory.
 */
export class CodexDriver implements Driver {
  readonly model: string;
  private readonly opts: CodexOptions;

  constructor(opts: CodexOptions) {
    this.opts = opts;
    this.model = opts.model;
  }

  async drive(req: DriveRequest): Promise<DriverResult> {
    // WebMCP: whatever tools the page registered at first render. None means screen only.
    const pageTools = ((await req.desktop.pageTools?.()) ?? []).filter((t) => /^[a-z][a-z0-9_]{0,63}$/.test(t.name));
    // Kept with the trace so a reader can check which tools each trial was offered.
    await writeFile(join(req.traceDir, 'page-tools.json'), JSON.stringify(pageTools.map((t) => t.name)));
    const bridge = await startBridge(req.desktop, req.traceDir, pageTools);
    const work = await mkdtemp(join(tmpdir(), 'agentsplit-codex-'));
    const q = JSON.stringify;
    const args = [
      'exec',
      '--json',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
      '--sandbox',
      'read-only',
      '-C',
      work,
      '-m',
      this.opts.model,
      ...DISABLED_FEATURES.flatMap((f) => ['--disable', f]),
      '-c',
      'web_search="disabled"',
      '-c',
      `model_reasoning_effort=${q(this.opts.reasoningEffort ?? 'medium')}`,
      '-c',
      `mcp_servers.desktop.command=${q(process.execPath)}`,
      '-c',
      `mcp_servers.desktop.args=[${q(MCP_SERVER)}]`,
      '-c',
      `mcp_servers.desktop.env.AGENTSPLIT_BRIDGE_URL=${q(bridge.url)}`,
      '-c',
      `mcp_servers.desktop.env.AGENTSPLIT_BRIDGE_TOKEN=${q(bridge.token)}`,
      ...TOOLS.flatMap((t) => ['-c', `mcp_servers.desktop.tools.${t.name}.approval_mode="approve"`]),
      ...(pageTools.length
        ? [
            '-c',
            `mcp_servers.website.command=${q(process.execPath)}`,
            '-c',
            `mcp_servers.website.args=[${q(MCP_SERVER)}]`,
            '-c',
            `mcp_servers.website.env.AGENTSPLIT_BRIDGE_URL=${q(bridge.url)}`,
            '-c',
            `mcp_servers.website.env.AGENTSPLIT_BRIDGE_TOKEN=${q(bridge.token)}`,
            '-c',
            'mcp_servers.website.env.AGENTSPLIT_MCP_MODE="website"',
            ...pageTools.flatMap((t) => ['-c', `mcp_servers.website.tools.${t.name}.approval_mode="approve"`]),
          ]
        : []),
      prompt(req.instruction),
    ];

    const env = { ...process.env };
    for (const k of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY']) delete env[k];

    const events: any[] = [];
    let stderr = '';
    let timedOut = false;
    const exit = await new Promise<number>((resolve) => {
      const child = spawn(this.opts.bin ?? 'codex', args, { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          try {
            events.push(JSON.parse(line));
          } catch {
            /* non-JSON noise */
          }
        }
      });
      child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-8000)));
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }, req.limits.seconds * 1000);
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(code ?? -1);
      });
    });

    await bridge.close();
    await rm(work, { recursive: true, force: true });
    await writeFile(join(req.traceDir, 'agent-events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n'));

    const usage = sumUsage(events);
    const offTools = events.filter(
      (e) => e.type === 'item.completed' && ['command_execution', 'file_change', 'web_search'].includes(e.item?.type),
    );
    const failed = events.find((e) => e.type === 'turn.failed' || e.type === 'error');
    const status = timedOut ? 'timeout' : exit === 0 && !failed ? 'finished' : 'error';
    return {
      status,
      usage,
      steps: bridge.steps,
      error:
        offTools.length > 0
          ? `agent used a non-desktop tool: ${offTools.map((e) => e.item.type).join(', ')}`
          : status === 'error'
            ? (failed?.error?.message ?? failed?.message ?? stderr.slice(-500))
            : undefined,
    };
  }
}

/**
 * Codex reports usage per turn on `turn.completed`; input is inclusive of the
 * cached part. Null when no turn reported usage, so missing data is never
 * mistaken for zero.
 */
export function sumUsage(events: any[]): Usage | null {
  const turns = events.filter((e) => e.type === 'turn.completed' && e.usage).map((e) => e.usage);
  if (!turns.length) return null;
  return {
    inputTokens: turns.reduce((s, u) => s + (u.input_tokens ?? 0), 0),
    cachedInputTokens: turns.reduce((s, u) => s + (u.cached_input_tokens ?? 0), 0),
    outputTokens: turns.reduce((s, u) => s + (u.output_tokens ?? 0) + (u.reasoning_output_tokens ?? 0), 0),
  };
}
