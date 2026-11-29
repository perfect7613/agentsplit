import type { Desktop } from '@agentsplit/core';

/**
 * The agent's whole action vocabulary: what a person at the screen could do.
 * Defined once and shared by the MCP server (schemas) and the bridge (execution).
 */
export const KEYS = [
  'Return',
  'Tab',
  'shift+Tab',
  'Escape',
  'BackSpace',
  'Delete',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'Page_Up',
  'Page_Down',
  'space',
  'ctrl+a',
  'ctrl+f',
];

const xy = {
  x: { type: 'integer', minimum: 0, maximum: 1279, description: 'Pixels from the left edge of the screenshot' },
  y: { type: 'integer', minimum: 0, maximum: 799, description: 'Pixels from the top edge of the screenshot' },
};

export const TOOLS = [
  { name: 'screenshot', description: 'Take a screenshot of the whole 1280x800 screen.', properties: {} },
  { name: 'click', description: 'Left-click at a point on the screen.', properties: xy },
  { name: 'double_click', description: 'Double-click at a point on the screen.', properties: xy },
  { name: 'hover', description: 'Move the mouse pointer to a point without clicking.', properties: xy },
  { name: 'type_text', description: 'Type text into the focused field.', properties: { text: { type: 'string', maxLength: 300 } } },
  { name: 'press_key', description: 'Press one key or shortcut.', properties: { key: { type: 'string', enum: KEYS } } },
  {
    name: 'scroll',
    description: 'Scroll the element under a point.',
    properties: {
      ...xy,
      direction: { type: 'string', enum: ['up', 'down'] },
      amount: { type: 'integer', minimum: 1, maximum: 15, description: 'Wheel clicks' },
    },
  },
] as const;

export type ToolName = (typeof TOOLS)[number]['name'];

export type ToolOutput = { kind: 'image'; png: Buffer } | { kind: 'text'; text: string };

const int = (v: unknown, lo: number, hi: number, name: string) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`${name} must be an integer from ${lo} to ${hi}`);
  return v;
};

/** Validate and perform one tool call against a desktop. */
export async function perform(desktop: Desktop, name: string, args: Record<string, unknown>): Promise<ToolOutput> {
  const x = () => int(args.x, 0, desktop.width - 1, 'x');
  const y = () => int(args.y, 0, desktop.height - 1, 'y');
  switch (name) {
    case 'screenshot':
      return { kind: 'image', png: await desktop.screenshot() };
    case 'click':
      await desktop.click(x(), y(), 1);
      break;
    case 'double_click':
      await desktop.click(x(), y(), 2);
      break;
    case 'hover':
      await desktop.move(x(), y());
      break;
    case 'type_text':
      if (typeof args.text !== 'string' || !args.text || args.text.length > 300) throw new Error('text must be 1-300 characters');
      await desktop.type(args.text);
      break;
    case 'press_key':
      if (typeof args.key !== 'string' || !KEYS.includes(args.key)) throw new Error(`key must be one of ${KEYS.join(', ')}`);
      await desktop.key(args.key);
      break;
    case 'scroll':
      if (args.direction !== 'up' && args.direction !== 'down') throw new Error('direction must be up or down');
      await desktop.scroll(x(), y(), args.direction, int(args.amount, 1, 15, 'amount'));
      break;
    default:
      throw new Error(`unknown tool ${name}`);
  }
  return { kind: 'text', text: 'Done. Take a screenshot to see the result.' };
}
