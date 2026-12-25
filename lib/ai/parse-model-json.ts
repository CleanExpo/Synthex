/**
 * Read the JSON a model wrote. Models often wrap it in a Markdown fence or a
 * sentence, and sometimes leave fields out. The answer is either valid against
 * `schema` or an error: a caller never saves a gap as if it were a result.
 */
import type { ZodType } from 'zod';

export function parseModelJson<T>(text: string, schema: ZodType<T>): T {
  const start = text.search(/[[{]/);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (start === -1 || end < start) throw new Error('AI returned no JSON');
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error('AI returned unreadable JSON');
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      `AI answer has the wrong shape: ${parsed.error.issues
        .slice(0, 3)
        .map(i => `${i.path.join('.') || 'answer'} ${i.message}`)
        .join('; ')}`
    );
  }
  return parsed.data;
}
