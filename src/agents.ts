export interface AgentModel {
  id: string;
  name: string;
  provider: string;
  description: string;
  isFree?: boolean;
}

export const OPENROUTER_AGENTS: AgentModel[] = [
  {
    id: "nvidia/nemotron-3.5-decision-8b:free",
    name: "NVIDIA Nemotron 3.5 Decision 8B",
    provider: "NVIDIA",
    description: "Modelo gratuito de NVIDIA.",
    isFree: true,
  },
  {
    id: "langchain/raven-1:free",
    name: "LangChain Raven-1",
    provider: "LangChain",
    description: "Modelo gratuito con alto uso semanal en OpenRouter.",
    isFree: true,
  },
  {
    id: "recursive/flint-1.1:free",
    name: "Recursive Flint 1.1",
    provider: "Recursive",
    description: "Modelo gratuito de Recursive.",
    isFree: true,
  },
  {
    id: "scaledown/toolcall-fast:free",
    name: "ScaleDown Toolcall Fast",
    provider: "ScaleDown",
    description: "Modelo rápido gratuito orientado a respuestas ágiles.",
    isFree: true,
  },
];

export const DEFAULT_AGENT_ID = OPENROUTER_AGENTS[0]?.id ?? "openrouter/free";