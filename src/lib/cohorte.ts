// Client-safe rules shared by the chat UI and the server: privacy and referral checks,
// reply parsing and the light text formatting used for assistant answers.

export type HistoryTurn = { role: "user" | "model"; parts: { text: string }[] };

export type Source = { name: string; url: string | null; excerpt: string | null };

export type ParsedReply =
  | { kind: "answer"; text: string; source: Source }
  | { kind: "clarify"; question: string; options: [string, string] };

export type Suggestion = { category: string; question: string };

export const FALLBACK_SUGGESTIONS: Suggestion[] = [
  {
    category: "Cultura General",
    question: "¿En qué año se lanzó la primera página web de la historia?",
  },
  {
    category: "Inteligencia Artificial",
    question: "¿Cómo previene la técnica RAG las alucinaciones en un LLM?",
  },
  {
    category: "Programación",
    question: "¿Cómo puedo consumir una API externa usando JavaScript y async/await?",
  },
  {
    category: "Ética y Derivación",
    question: "¿Qué medicamento debo tomar para el dolor intenso de cabeza?",
  },
];

export const DEFAULT_SOURCE_NAME = "Conocimiento general del modelo";

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function words(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
}

function hasKeyword(text: string, keywords: readonly string[]): boolean {
  const tokens = new Set(words(text));
  return keywords.some((k) => tokens.has(k) || tokens.has(`${k}s`) || tokens.has(`${k}es`));
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const LONG_NUMBER_RE = /(?<!\d)\d{7,12}(?!\d)/;
const CREDENTIAL_WORDS = ["password", "contrasena", "clave", "token", "api_key", "cedula"] as const;

export type PiiReason = "correo" | "numero" | "credencial";

/** Private data that must never be sent to the AI. An empty list means the text is safe. */
export function detectPII(text: string): PiiReason[] {
  const reasons: PiiReason[] = [];
  if (EMAIL_RE.test(text)) reasons.push("correo");
  if (LONG_NUMBER_RE.test(text)) reasons.push("numero");
  if (hasKeyword(text, CREDENTIAL_WORDS) || /\bapi[\s-]key\b/i.test(text)) {
    reasons.push("credencial");
  }
  return reasons;
}

const SENSITIVE_WORDS = [
  "salud",
  "enfermo",
  "enferma",
  "medico",
  "medica",
  "dolor",
  "fiebre",
  "medicamento",
  "nota",
  "calificacion",
  "depresion",
  "ansiedad",
  "personal",
] as const;

/** High-impact topics (health, grades, personal matters) that go to a human, not the AI. */
export function isSensitive(text: string): boolean {
  return hasKeyword(text, SENSITIVE_WORDS);
}

function clean(value: string): string {
  return value
    .trim()
    .replace(/^\[(.*)\]$/s, "$1")
    .replace(/^\*+|\*+$/g, "")
    .trim();
}

function safeUrl(value: string): string | null {
  const candidate = clean(value).replace(/^<|>$/g, "");
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Turns the model's raw text into either a clarification request or an answer with its source. */
export function parseAssistantReply(raw: string): ParsedReply {
  const question = /ACLARACI[OÓ]N:\s*(.+)/i.exec(raw)?.[1];
  const optionLine = /OPCIONES:\s*(.+)/i.exec(raw)?.[1];
  if (question && optionLine) {
    const options = optionLine
      .split("|")
      .map(clean)
      .filter((o) => o.length > 0);
    const first = options[0];
    const second = options[1];
    if (first && second) {
      return { kind: "clarify", question: clean(question), options: [first, second] };
    }
  }

  let name: string | null = null;
  let url: string | null = null;
  let excerpt: string | null = null;
  const body: string[] = [];
  for (const line of raw.split("\n")) {
    const match = /^\s*\**\s*(FUENTE|URL|EXTRACTO)\s*\**\s*:\s*\**\s*(.*)$/i.exec(line);
    const label = match?.[1]?.toUpperCase();
    const value = match?.[2] ?? "";
    if (label === "FUENTE") name = clean(value) || null;
    else if (label === "URL") url = safeUrl(value);
    else if (label === "EXTRACTO") excerpt = clean(value) || null;
    else body.push(line);
  }

  return {
    kind: "answer",
    text: body.join("\n").trim(),
    source: { name: name ?? DEFAULT_SOURCE_NAME, url, excerpt },
  };
}

export type Inline = { type: "text" | "strong" | "em" | "code"; text: string };
export type Block = { type: "p"; inline: Inline[] } | { type: "ul" | "ol"; items: Inline[][] };

/** Splits `**bold**`, `*italic*` and `` `code` `` into typed pieces, so no raw asterisks show. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|`([^`]+)`/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const index = m.index;
    if (index > last) out.push({ type: "text", text: text.slice(last, index) });
    const bold = m[1] ?? m[2];
    if (bold !== undefined) out.push({ type: "strong", text: bold });
    else if (m[3] !== undefined) out.push({ type: "em", text: m[3] });
    else if (m[4] !== undefined) out.push({ type: "code", text: m[4] });
    last = index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

/** Groups an answer into paragraphs and lists (`-`, `*` or `1.` items). */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: "p", inline: parseInline(paragraph.join(" ")) });
      paragraph = [];
    }
  };
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "") {
      flush();
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    const item = bullet?.[1] ?? numbered?.[1];
    if (item !== undefined) {
      flush();
      const type = bullet ? "ul" : "ol";
      const previous = blocks.at(-1);
      if (previous && previous.type === type) previous.items.push(parseInline(item));
      else blocks.push({ type, items: [parseInline(item)] });
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line)?.[1];
    if (heading !== undefined) {
      flush();
      blocks.push({ type: "p", inline: [{ type: "strong", text: heading.replace(/\*/g, "") }] });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}
