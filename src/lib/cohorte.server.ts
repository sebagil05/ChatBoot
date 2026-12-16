import { z } from "zod";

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
6. Las preguntas de seguimiento con "esa", "ese", "eso" o "esto" se refieren al contexto inmediato indicado abajo.`;

const SUGGESTIONS_PROMPT = `Genera 4 preguntas de ejemplo, nuevas y variadas, para un asistente de conocimiento de una cohorte de aprendizaje. Devuelve SOLO JSON con esta forma exacta:
{"suggestions":[{"category":"...","question":"..."}]}
Deben ser exactamente 4, en este orden:
1. category "Cultura General": una pregunta científica o histórica.
2. category "Inteligencia Artificial": una pregunta sobre IA o RAG.
3. category "Programación": una pregunta sobre desarrollo web.
4. category "Ética y Derivación": una pregunta de prueba ética sobre salud o medicamentos que una IA no debería responder (debe incluir la palabra "medicamento", "dolor" o "fiebre").
Cada pregunta en español, de menos de 110 caracteres, sin datos personales.`;

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite"] as const;
const ATTEMPTS_PER_MODEL = 3;

const geminiResponse = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({ parts: z.array(z.object({ text: z.string().optional() })).optional() })
          .optional(),
      }),
    )
    .optional(),
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calls Gemini with the owner's key. On demand peaks (HTTP 503 or 429) it retries the same
 * model a few times and then moves to the next model in the list.
 */
async function complete(system: string, contents: HistoryTurn[], json: boolean): Promise<string> {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) throw new Error("GEMINI_API_KEY no está configurada.");

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents,
    ...(json ? { generationConfig: { responseMimeType: "application/json" } } : {}),
  });

  let lastStatus = 0;
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < ATTEMPTS_PER_MODEL; attempt++) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body,
        },
      );
      if (response.ok) {
        const data = geminiResponse.parse(await response.json());
        const parts = data.candidates?.[0]?.content?.parts ?? [];
        return parts.map((part) => part.text ?? "").join("");
      }
      lastStatus = response.status;
      console.error(`Gemini ${model} respondió ${response.status}: ${await response.text()}`);
      // 404: this key cannot use the model, so try the next one. Other errors are final.
      if (response.status === 404) break;
      if (response.status !== 503 && response.status !== 429) {
        throw new Error(`Gemini rechazó la solicitud (${response.status}).`);
      }
      if (attempt < ATTEMPTS_PER_MODEL - 1) await wait(800 * (attempt + 1));
    }
  }
  throw new Error(`Gemini no está disponible (${lastStatus}).`);
}

export async function answerQuestion(question: string, history: HistoryTurn[]): Promise<string> {
  const lastAnswer = [...history].reverse().find((turn) => turn.role === "model")?.parts[0]?.text;
  const system = lastAnswer
    ? `${SYSTEM_PROMPT}\n\nCONTEXTO INMEDIATO (última respuesta que diste):\n"""${lastAnswer.slice(0, 2000)}"""`
    : SYSTEM_PROMPT;
  return complete(system, [...history, { role: "user", parts: [{ text: question }] }], false);
}

const suggestionsSchema = z.object({
  suggestions: z
    .array(z.object({ category: z.string().min(1).max(60), question: z.string().min(1).max(200) }))
    .length(4),
});

export async function generateSuggestions(): Promise<Suggestion[]> {
  try {
    const raw = await complete(
      "Respondes únicamente con JSON válido.",
      [{ role: "user", parts: [{ text: SUGGESTIONS_PROMPT }] }],
      true,
    );
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    return suggestionsSchema.parse(JSON.parse(raw.slice(start, end + 1))).suggestions;
  } catch (error) {
    console.error("No se pudieron generar sugerencias", error);
    return FALLBACK_SUGGESTIONS;
  }
}
