export interface AgentModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  isFree?: boolean;
}

export const OPENROUTER_AGENTS: AgentModel[] = [
  {
    id: "google/gemini-2.0-flash-lite-preview-02-05:free",
    name: "Gemini 2.0 Flash Lite",
    provider: "Google",
    description: "Rápido y ligero para consultas educativas.",
    isFree: true,
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    name: "Llama 3.3 70B",
    provider: "Meta",
    description: "Buen razonamiento general y redacción.",
    isFree: true,
  },
  {
    id: "deepseek/deepseek-r1:free",
    name: "DeepSeek R1",
    provider: "DeepSeek",
    description: "Enfocado en lógica paso a paso y código.",
    isFree: true,
  },
  {
    id: "mistralai/mistral-7b-instruct:free",
    name: "Mistral 7B",
    provider: "Mistral",
    description: "Modelo ágil para respuestas concisas.",
    isFree: true,
  },
];

export const DEFAULT_AGENT_ID = OPENROUTER_AGENTS[0]?.id ?? "google/gemini-2.0-flash-lite-preview-02-05:free";