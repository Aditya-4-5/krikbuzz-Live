/**
 * Local fast moderation screen for cricket fan chat (English + common Hindi/Hinglish abuse).
 * Paired with an optional LLM moderation pass when an AI provider API key is configured.
 */

const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(fuck(?:ing|er|ed|s)?|motherfucker|shithead|bullshit|asshole|bitch(?:es)?|bastard|dickhead|cunt|slut|whore|prick|twat|wanker|moron|idiot|stupid\s+idiot)\b/i, reason: 'Profanity or abusive language is not allowed in match chat.' },
  { pattern: /\b(nigg(?:er|a)|faggot|fag|retard(?:ed)?|chink|kike|spic|paki)\b/i, reason: 'Hate speech or slurs are strictly prohibited.' },
  { pattern: /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill\s+you|shoot\s+you|bomb\s+the\s+stadium)\b/i, reason: 'Threats or violent content are strictly prohibited.' },
  { pattern: /\b(madarchod|behenchod|bhosdike|chutiya|gaandu|harami|randi|kamina|kutte|sale\s+kutte|mc\s+bc|bc\s+mc)\b/i, reason: 'Abusive language is not allowed in match chat.' },
  { pattern: /(.)\1{9,}/i, reason: 'Repeated character spam detected.' },
  { pattern: /\b(scam|free\s+money|click\s+here\s+to\s+win|bit\.ly\/\S+|telegram\.me\/\S+)\b/i, reason: 'Spam or suspicious promotional links are not allowed.' },
];

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

export function runLocalModeration(text: string): ModerationResult {
  const normalized = text.trim();
  if (!normalized) {
    return { allowed: false, reason: 'Message cannot be empty.' };
  }
  for (const rule of BLOCKED_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return { allowed: false, reason: rule.reason };
    }
  }
  // Excessive caps check for aggressive shouting spam (only for longer texts)
  if (normalized.length >= 20) {
    const letters = normalized.replace(/[^a-zA-Z]/g, '');
    if (letters.length >= 16) {
      const upper = letters.replace(/[^A-Z]/g, '').length;
      if (upper / letters.length > 0.9 && /(hate|die|kill|trash|loser|scam)/i.test(normalized)) {
        return { allowed: false, reason: 'Aggressive abusive text is not allowed.' };
      }
    }
  }
  return { allowed: true };
}
