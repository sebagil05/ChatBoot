export interface AgentModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  isFree?: boolean;
}

export const OPENROUTER_AGENTS: AgentModel[] = [
  {
    id: "openrouter/free",
    name: "Auto (Gratis)",
    provider: "OpenRouter",
    description: "Elige automáticamente un modelo gratuito de chat disponible.",
    isFree: true,
  },
  // Ejemplo: reemplaza estos IDs por los que copies directamente de openrouter.ai/models
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    name: "Llama 3.3 70B",
    provider: "Meta",
    description: "Modelo gratuito de chat de Meta.",
    isFree: true,
  },
  {
    id: "google/gemma-3-27b-it:free",
    name: "Gemma 3 27B",
    provider: "Google",
    description: "Modelo gratuito de chat de Google.",
    isFree: true,
  },
];

export const DEFAULT_AGENT_ID = OPENROUTER_AGENTS[0]?.id ?? "openrouter/free";