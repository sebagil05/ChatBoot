export interface AgentModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  isFree?: boolean;
}

export const OPENROUTER_AGENTS: AgentModel[] = [
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    provider: "Google",
    description: "Modelo rápido y estable de Google con tu GEMINI_API_KEY.",
    isFree: true,
  },
  {
    id: "openrouter/free",
    name: "Auto (OpenRouter Gratis)",
    provider: "OpenRouter",
    description: "Respaldo automático con modelos gratuitos de OpenRouter.",
    isFree: true,
  },
];

export const DEFAULT_AGENT_ID = OPENROUTER_AGENTS[0]?.id ?? "gemini-2.5-flash";