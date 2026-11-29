// The three seams AgentSplit varies across. Each has two or more adapters in
// this repo; see docs/adr/0002-three-seams.md.

import type { Budget, DriverResult, OpenedTrial, TrialSpec, Verdict } from './types.ts';

/**
 * The app under test. It owns fixtures, the Flagsmith flag evaluation and the
 * answer key; AgentSplit never sees which variant a trial gets until grading.
 *
 * Adapters: HttpTarget (any app that mounts @agentsplit/target-kit), and
 * in-process fakes in tests.
 */
export interface Target {
  open(spec: TrialSpec): Promise<OpenedTrial>;
  /** Grade the final state. Must be idempotent: grading never changes state. */
  verdict(trialId: string): Promise<Verdict>;
}

/**
 * A screen an agent can see and act on.
 *
 * Adapters: RenderSandboxDesktop (Xvfb + Chromium in a Render Sandbox), and
 * PlaywrightDesktop (local headless Chromium, for development and tests).
 */
export interface Desktop {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** Fresh browser profile showing `url`. */
  reset(url: string): Promise<void>;
  screenshot(): Promise<Buffer>;
  click(x: number, y: number, count?: 1 | 2): Promise<void>;
  move(x: number, y: number): Promise<void>;
  type(text: string): Promise<void>;
  key(keysym: string): Promise<void>;
  scroll(x: number, y: number, direction: 'up' | 'down', clicks: number): Promise<void>;
  close(): Promise<void>;
  /**
   * Tools the current page registered for agents with WebMCP
   * (`navigator.modelContext.registerTool`). Empty when the page offers none.
   * Optional: desktops that cannot reach the page's JavaScript leave it out.
   */
  pageTools?(): Promise<PageTool[]>;
  /** Run one page tool in the page and return its JSON result as text. */
  callPageTool?(name: string, args: Record<string, unknown>): Promise<string>;
}

/** A tool a web page offers to agents (WebMCP). */
export interface PageTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface DriveRequest {
  instruction: string;
  desktop: Desktop;
  /** Hard stop. Separate from the scoring budget, which is applied after the run. */
  limits: { seconds: number };
  /** Directory the driver writes frames into. */
  traceDir: string;
}

/**
 * An agent harness. It decides what to do; the Desktop decides what is allowed.
 *
 * Adapters: CodexDriver (Codex CLI on a ChatGPT sign-in, acting through the
 * desktop MCP server) and ScriptedDriver (deterministic, for tests and smoke runs).
 */
export interface Driver {
  readonly model: string;
  drive(req: DriveRequest): Promise<DriverResult>;
}

/** Outcome events, keyed by the same identity Flagsmith used for the exposure. */
export interface OutcomeEvent {
  event: string;
  value?: number;
}

/**
 * Where outcomes go. Adapters: FlagsmithSink (trackEvent + flushEvents) and MemorySink.
 */
export interface OutcomeSink {
  record(identity: string, events: OutcomeEvent[]): Promise<void>;
  close(): Promise<void>;
}

export type { Budget };
