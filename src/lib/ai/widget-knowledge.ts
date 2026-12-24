import {
  formatKnowledgeEntry,
  TURN_KNOWLEDGE_HEADING,
  type KnowledgeEntry,
} from './system-prompt-builder';

/**
 * Chooses the knowledge base entries the widget sends with one turn.
 *
 * Sending the whole knowledge base on every turn is what made a widget
 * conversation expensive. Instead each turn gets the entries that share the
 * most words with the visitor's latest message (title words count double),
 * within a character budget the platform sets (platform_settings
 * widget_kb_char_budget). The visitor's previous message breaks ties, so a
 * short follow-up ("how much is it?") keeps the subject it follows. Entries
 * that match nothing fill any room left, in the order the client wrote them.
 */

const STOP_WORDS = new Set([
  'about', 'after', 'also', 'and', 'any', 'are', 'can', 'could', 'did', 'does', 'for', 'from',
  'get', 'had', 'has', 'have', 'hello', 'her', 'here', 'him', 'his', 'how', 'its', 'just',
  'like', 'may', 'more', 'need', 'not', 'now', 'our', 'out', 'please', 'she', 'should', 'some',
  'than', 'thank', 'thanks', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they',
  'this', 'those', 'want', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will',
  'with', 'would', 'you', 'your',
]);

/** Lower-case words of three or more letters or digits, without stop words. */
export function keywords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((w) => w.length >= 3 && !STOP_WORDS.has(w)));
}

function overlap(query: Set<string>, title: Set<string>, body: Set<string>): number {
  let score = 0;
  for (const word of query) {
    if (title.has(word)) score += 2;
    else if (body.has(word)) score += 1;
  }
  return score;
}

export interface TurnKnowledgeInput {
  entries: KnowledgeEntry[];
  /** The visitor's message this turn. */
  latestMessage: string;
  /** The visitor's message before it, if any. */
  previousMessage?: string | null;
  /** The most characters the whole knowledge message may hold. */
  charBudget: number;
}

const TRUNCATION_MARK = '…';

/**
 * The knowledge message for one turn, or null when nothing fits or the
 * client has no knowledge base. Never longer than the budget.
 */
export function buildTurnKnowledge(input: TurnKnowledgeInput): string | null {
  const { entries, latestMessage, previousMessage, charBudget } = input;
  if (entries.length === 0 || charBudget <= 0) return null;

  const latest = keywords(latestMessage);
  const previous = keywords(previousMessage ?? '');
  const ranked = entries
    .map((entry, index) => {
      const title = keywords(`${entry.title} ${entry.category ?? ''}`);
      const body = keywords(entry.content);
      return {
        entry,
        index,
        score: overlap(latest, title, body),
        tieBreak: overlap(previous, title, body),
      };
    })
    .sort((a, b) => b.score - a.score || b.tieBreak - a.tieBreak || a.index - b.index);

  const lines: string[] = [];
  let used = TURN_KNOWLEDGE_HEADING.length;
  for (const { entry } of ranked) {
    const block = formatKnowledgeEntry(entry, lines.length + 1);
    const cost = block.length + 1; // the newline before it
    if (used + cost <= charBudget) {
      lines.push(block);
      used += cost;
      continue;
    }
    if (lines.length === 0) {
      // The most relevant entry alone is larger than the budget: send its start.
      const room = charBudget - used - 1 - TRUNCATION_MARK.length;
      if (room > 0) {
        lines.push(block.slice(0, room).trimEnd() + TRUNCATION_MARK);
      }
      break;
    }
    // A shorter, less relevant entry may still fit in the room left.
  }

  if (lines.length === 0) return null;
  return [TURN_KNOWLEDGE_HEADING, ...lines].join('\n');
}
