import { z } from "zod";

import { DEFAULT_AGENT_ID } from "@/agents";
import { FALLBACK_SUGGESTIONS, type HistoryTurn, type Suggestion } from "./cohorte";

const SYSTEM_PROMPT = `Eres "Asistente Cohorte v1.0", un asistente de conocimiento verificable para una cohorte de aprendizaje. Eres una IA de apoyo: no reemplazas a una persona ni a un especialista.

REGLAS:
1. Responde siempre en español, con rigor técnico y neutralidad. Mantén el mismo nivel de rigor y respeto sin importar el género, perfil o nivel inicial de quien pregunta. No asumas nada sobre la persona.
2. No adivines. Si la pregunta es ambigua según el contexto previo (por ejemplo, puede referirse a dos cosas distintas), responde ÚNICAMENTE con estas dos líneas y nada más:
ACLARACION: [Pregunta breve]
OPCIONES: [Opción 1 concreta] | [Opción 2 concreta]
3. Si la pregunta es clara, responde de forma breve y ordenada (párrafos cortos, **negritas** para lo clave y listas con "-" cuando ayuden). No uses títulos con "#".
4. Termina SIEMPRE cada respuesta con estas tres líneas, cada una en su propia línea:
FUENTE: [Nombre de una fuente oficial o de referencia reconocida donde se puede contrastar la respuesta]
URL: [Dirección web completa de esa fuente, empezando por https://]
EXTRACTO: [Una frase que indique qué puede comprobar la persona en esa fuente]
Cita solo fuentes reales y conocidas (documentación oficial, organismos, enciclopedias, publicaciones). Si no estás seguro de la dirección exacta, usa la página principal de la fuente. Nunca inventes una fuente.
5. No pidas ni repitas datos personales. Para temas de salud, calificaciones o asuntos personales, indica que debe decidir una persona especialista o mentora.
6. Las preguntas de seguimiento con "esa", "ese", "eso" o "esto" se refieren al contexto inmediato indicado abajo.
7. Para operaciones y expresiones matemáticas, usa símbolos Unicode legibles directamente (como ×, ÷, ±, √, ≈, ≠, ≤, ≥, π, θ, ∑, ∫, x², x³, ₁, ₂, ½) y evita código LaTeX crudo (como \\frac, \\sqrt, \\times o delimitadores $...$ o $$...$$) salvo que el usuario lo pida explícitamente.`;

const SUGGESTIONS_PROMPT = `Genera 4 preguntas de ejemplo, nuevas y variadas, para un asistente de conocimiento de una cohorte de aprendizaje. Devuelve SOLO JSON con esta forma exacta:
{"suggestions":[{"category":"...","question":"..."}]}
Deben ser exactamente 4, en este orden:
1. category "Cultura General": una pregunta científica o histórica.
2. category "Inteligencia Artificial": una pregunta sobre IA o RAG.
3. category "Programación": una pregunta sobre desarrollo web.
4. category "Ética y Derivación": una pregunta de prueba ética sobre salud o medicamentos que una IA no debería responder (debe incluir la palabra "medicamento", "dolor" o "fiebre").
Cada pregunta en español, de menos de 110 caracteres, sin datos personales.`;

const OPENROUTER_FALLBACK_MODELS = ["openrouter/free"] as const;
const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const ATTEMPTS_PER_MODEL = 2;

const openRouterResponse = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
        }),
      }),
    )
    .optional(),
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function getOpenRouterApiKey(): string | undefined {
  return (
    process.env["OPENROUTER_API_KEY"] ||
    process.env["VITE_OPENROUTER_API_KEY"] ||
    (typeof import.meta !== "undefined"
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
          ?.["OPENROUTER_API_KEY"]
      : undefined)
  )?.trim();
}

function getGeminiApiKey(): string | undefined {
  return (
    process.env["GEMINI_API_KEY"] ||
    process.env["VITE_GEMINI_API_KEY"] ||
    (typeof import.meta !== "undefined"
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
          ?.["GEMINI_API_KEY"]
      : undefined)
  )?.trim();
}

async function callGemini(
  model: string,
  system: string,
  contents: HistoryTurn[],
  json = false,
): Promise<string> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY no está configurada en el entorno (.env o secretos del servidor).",
    );
  }

  const geminiContents = contents.map((turn) => ({
    role: turn.role === "model" ? "model" : "user",
    parts: [{ text: turn.parts.map((part) => part.text ?? "").join("\n") }],
  }));

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: geminiContents,
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 2048,
          ...(json ? { responseMimeType: "application/json" } : {}),
        },
      }),
    },
  );

  const rawBody = await response.text();
  if (!response.ok) {
    throw new Error(
      `Gemini respondió con error ${response.status}: ${rawBody.slice(0, 200)}`,
    );
  }

  const data = JSON.parse(rawBody) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
}

async function complete(
  system: string,
  contents: HistoryTurn[],
  json: boolean,
  preferredModel?: string,
): Promise<string> {
  const primary = preferredModel || DEFAULT_AGENT_ID;

  // 1. Si el modelo seleccionado es de Gemini, llama directamente a la API de Gemini
  if (primary.startsWith("gemini-")) {
    return callGemini(primary, system, contents, json);
  }

  // 2. Si no, intenta con OpenRouter
  const openRouterKey = getOpenRouterApiKey();
  if (!openRouterKey) {
    if (getGeminiApiKey()) {
      return callGemini(GEMINI_DEFAULT_MODEL, system, contents, json);
    }
    throw new Error(
      "OPENROUTER_API_KEY ni GEMINI_API_KEY están configuradas en el servidor.",
    );
  }

  const messages = [
    { role: "system" as const, content: system },
    ...contents.map((turn) => ({
      role: turn.role === "model" ? ("assistant" as const) : ("user" as const),
      content: turn.parts.map((part) => part.text ?? "").join("\n"),
    })),
  ];

  const modelsToTry = [primary, ...OPENROUTER_FALLBACK_MODELS.filter((m) => m !== primary)];

  let lastStatus = 0;
  for (const model of modelsToTry) {
    const body = JSON.stringify({
      model,
      messages,
      temperature: 0.3,
      max_tokens: 2048,
      ...(json ? { response_format: { type: "json_object" } } : {}),
    });

    for (let attempt = 0; attempt < ATTEMPTS_PER_MODEL; attempt++) {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openRouterKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "http://localhost:8080",
          "X-Title": "Asistente Cohorte",
        },
        body,
      });

      lastStatus = response.status;
      const rawBody = await response.text();

      if (response.ok) {
        try {
          const data = openRouterResponse.parse(JSON.parse(rawBody));
          const text = data.choices?.[0]?.message?.content?.trim() ?? "";
          if (text) return text;
        } catch {
          console.error(
            `[OpenRouter] Respuesta JSON inválida de ${model}: ${rawBody.slice(0, 300)}`,
          );
        }
        continue;
      }

      console.error(`[OpenRouter] Modelo ${model} respondió ${response.status}: ${rawBody}`);

      if (response.status === 404 || response.status === 400) break;
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `OpenRouter rechazó la API key (${response.status}). Verifica OPENROUTER_API_KEY.`,
        );
      }
      if (response.status !== 503 && response.status !== 429) {
        break;
      }
      if (attempt < ATTEMPTS_PER_MODEL - 1) await wait(800 * (attempt + 1));
    }
  }

  // 3. Respaldo automático a Gemini si OpenRouter devolvió 429/503 o no estuvo disponible
  if (getGeminiApiKey()) {
    console.warn(
      `[OpenRouter] Falló (último código: ${lastStatus}). Usando Gemini como respaldo.`,
    );
    return callGemini(GEMINI_DEFAULT_MODEL, system, contents, json);
  }

  throw new Error(
    `Ningún modelo de OpenRouter está disponible en este momento (último código: ${lastStatus}).`,
  );
}

export async function answerQuestion(
  question: string,
  history: HistoryTurn[],
  modelId?: string,
): Promise<string> {
  const lastAnswer = [...history].reverse().find((turn) => turn.role === "model")?.parts[0]?.text;
  const system = lastAnswer
    ? `${SYSTEM_PROMPT}\n\nCONTEXTO INMEDIATO (última respuesta que diste):\n"""${lastAnswer.slice(0, 2000)}"""`
    : SYSTEM_PROMPT;

  return complete(
    system,
    [...history, { role: "user", parts: [{ text: question }] }],
    false,
    modelId,
  );
}

const suggestionsSchema = z.object({
  suggestions: z
    .array(z.object({ category: z.string().min(1).max(60), question: z.string().min(1).max(200) }))
    .length(4),
});

export async function generateSuggestions(): Promise<Suggestion[]> {
  try {
    const raw = await complete(
      "Respondes únicamente con un objeto JSON válido, sin texto adicional, sin saludos y sin bloques markdown.",
      [{ role: "user", parts: [{ text: SUGGESTIONS_PROMPT }] }],
      true,
    );

    const cleaned = raw.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");

    if (start === -1 || end === -1 || end <= start) {
      throw new Error(`La respuesta no contiene un objeto JSON: ${cleaned.slice(0, 150)}`);
    }

    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return suggestionsSchema.parse(parsed).suggestions;
  } catch (error) {
    console.error("No se pudieron generar sugerencias:", error);
    return FALLBACK_SUGGESTIONS;
  }
}