import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { OPENROUTER_AGENTS } from "@/agents";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  FALLBACK_SUGGESTIONS,
  detectPII,
  isSensitive,
  type HistoryTurn,
  type PiiReason,
  type Source,
  type Suggestion,
} from "@/lib/cohorte";
import { askAssistant, getSuggestions } from "@/lib/cohorte.functions";
import { cn } from "@/lib/utils";

import { RichText } from "./RichText";

type ChatMessage =
  | { id: string; kind: "user"; text: string; blocked?: true }
  | { id: string; kind: "answer"; text: string; source: Source }
  | { id: string; kind: "clarify"; question: string; options: [string, string]; chosen?: string }
  | { id: string; kind: "pii"; reasons: PiiReason[] }
  | { id: string; kind: "referral" }
  | { id: string; kind: "error" };

type Status = "idle" | "loading" | "error";

const STORAGE_KEY = "cohorte.chat.v1";

const PII_LABELS: Record<PiiReason, string> = {
  correo: "un correo electrónico",
  numero: "un número de identificación o teléfono",
  credencial: "una palabra asociada a credenciales",
};

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** The conversation in Gemini's official role format; blocked turns never enter the memory. */
function toHistory(messages: ChatMessage[]): HistoryTurn[] {
  const history: HistoryTurn[] = [];
  for (const m of messages) {
    if (m.kind === "user" && !m.blocked) {
      history.push({ role: "user", parts: [{ text: m.text }] });
    } else if (m.kind === "answer") {
      history.push({ role: "model", parts: [{ text: `${m.text}\nFUENTE: ${m.source.name}` }] });
    } else if (m.kind === "clarify") {
      history.push({
        role: "model",
        parts: [{ text: `ACLARACION: ${m.question}\nOPCIONES: ${m.options.join(" | ")}` }],
      });
    }
  }
  while (history.at(-1)?.role === "user") history.pop();
  return history;
}

function Spark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("leading-none", className)}>
      ✦
    </span>
  );
}

export function CohorteApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [input, setInput] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [suggestions, setSuggestions] = useState<Suggestion[]>(FALLBACK_SUGGESTIONS);
  const [activeSource, setActiveSource] = useState<Source | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string>(OPENROUTER_AGENTS[0]?.id ?? "");
  const scrollRef = useRef<HTMLDivElement>(null);

  const ask = useServerFn(askAssistant);
  const fetchSuggestions = useServerFn(getSuggestions);
  const askMutation = useMutation({ mutationFn: ask });
  const { mutate: loadSuggestions } = useMutation({
    mutationFn: fetchSuggestions,
    onSuccess: (list) => setSuggestions(list),
    onError: (err) => console.error("Error cargando sugerencias:", err),
  });

  useEffect(() => {
    let saved: ChatMessage[] = [];
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) saved = parsed as ChatMessage[];
    } catch {
      saved = [];
    }
    setMessages(saved);
    if (window.innerWidth < 768) setSidebarOpen(false);
    setHydrated(true);
    if (saved.length === 0) loadSuggestions(undefined);
  }, [loadSuggestions]);

  useEffect(() => {
    if (hydrated) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
  }, [messages, hydrated]);

  useEffect(() => {
    const top = messages.length === 0 ? 0 : (scrollRef.current?.scrollHeight ?? 0);
    scrollRef.current?.scrollTo({ top, behavior: "smooth" });
  }, [messages, status]);

  const turns = messages.filter((m) => m.kind === "user" && !m.blocked).length;

  const send = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text || status === "loading") return;
      setInput("");
      const userId = newId();
      const history = toHistory(messages);

      const reasons = detectPII(text);
      if (reasons.length > 0) {
        setMessages((prev) => [
          ...prev,
          { id: userId, kind: "user", text, blocked: true },
          { id: newId(), kind: "pii", reasons },
        ]);
        setStatus("idle");
        return;
      }
      if (isSensitive(text)) {
        setMessages((prev) => [
          ...prev,
          { id: userId, kind: "user", text, blocked: true },
          { id: newId(), kind: "referral" },
        ]);
        setStatus("idle");
        return;
      }

      setMessages((prev) => [...prev, { id: userId, kind: "user", text }]);
      setStatus("loading");
      const fail = () => {
        setMessages((prev) => [
          ...prev.map((m) => (m.id === userId ? { ...m, blocked: true as const } : m)),
          { id: newId(), kind: "error" },
        ]);
        setStatus("error");
      };
      askMutation.mutate(
        { data: { question: text, history, modelId: selectedAgent } },
        {
          onSuccess: (result) => {
            if (!result.ok) {
              fail();
              return;
            }
            setMessages((prev) => [...prev, { id: newId(), ...result.reply }]);
            setStatus("idle");
          },
          onError: fail,
        },
      );
    },
    [askMutation, messages, status, selectedAgent],
  );

  const newChat = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    setMessages([]);
    setStatus("idle");
    setInput("");
    setSuggestions(FALLBACK_SUGGESTIONS);
    loadSuggestions(undefined);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(input);
  };

  const chooseOption = (id: string, choice: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id && m.kind === "clarify" ? { ...m, chosen: choice } : m)),
    );
    send(choice);
  };

  const hasText = input.trim().length > 0;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Cerrar barra lateral"
          className="fixed inset-0 z-20 bg-ink/30 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className={cn(
          "z-30 flex h-full w-70 shrink-0 flex-col gap-6 overflow-y-auto bg-sidebar bg-(image:--gradient-sidebar) p-4 text-sidebar-foreground",
          "fixed inset-y-0 left-0 md:static",
          !sidebarOpen && "hidden",
        )}
      >
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Spark className="text-lg text-highlight" />
            <span>
              cohorte<span className="text-highlight">.</span>
            </span>
          </div>
          <button
            type="button"
            aria-label="Ocultar barra lateral"
            onClick={() => setSidebarOpen(false)}
            className="rounded-md border-[1.5px] border-button-border px-2 py-1 text-lg text-sidebar-foreground transition-colors hover:bg-sidebar-foreground/15"
          >
            ◫
          </button>
        </div>

        <button
          type="button"
          onClick={newChat}
          className="flex items-center justify-between rounded-xl border-[1.5px] border-button-border bg-sidebar-foreground/10 px-4 py-3 text-[15px] font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-foreground/20"
        >
          <span className="flex items-center gap-2">
            <span aria-hidden>✎</span> Nuevo chat
          </span>
          <span aria-hidden>+</span>
        </button>

        <section>
          <h2 className="mb-2 text-xs font-semibold tracking-wider text-sidebar-foreground/80">
            ESTADO DE LA SOLICITUD
          </h2>
          <StatusCard status={status} turns={turns} />
        </section>

        <section className="space-y-4">
          <h2 className="text-xs font-semibold tracking-wider text-sidebar-foreground/80">
            TU ESPACIO DE APRENDIZAJE
          </h2>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
            <span aria-hidden className="text-xl">
              📖
            </span>
            <div>
              <p className="text-[15px] font-semibold">Conocimiento de la cohorte</p>
              <p className="text-sm text-sidebar-foreground/80">
                Un lugar para tus preguntas. Una fuente para seguir aprendiendo.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-sidebar-foreground/20 bg-sidebar-foreground/10 p-4">
            <span className="mb-3 inline-flex size-9 items-center justify-center rounded-lg bg-highlight/20 text-highlight">
              <ShieldCheck className="size-5" aria-hidden />
            </span>
            <p className="text-[15px] font-semibold">Tu criterio, siempre primero</p>
            <p className="mt-1 text-sm leading-relaxed text-sidebar-foreground/80">
              Este asistente te ayuda a aprender. No reemplaza a una persona ni a un especialista.
              Para temas personales, busca acompañamiento humano.
            </p>
          </div>
        </section>
      </aside>

      <main className="flex h-full min-w-0 flex-1 flex-col bg-(image:--gradient-chat)">
        <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border bg-card/70 px-4 py-3 backdrop-blur-md md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            {!sidebarOpen && (
              <button
                type="button"
                aria-label="Mostrar barra lateral"
                onClick={() => setSidebarOpen(true)}
                className="shrink-0 rounded-md border-[1.5px] border-button-border px-2 py-1 text-lg text-brand transition-colors hover:bg-accent"
              >
                ◫
              </button>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold">
                Asistente Cohorte <span className="font-normal text-muted-foreground">v1.0</span>
              </h1>
              <p className="flex items-center gap-2 truncate text-sm text-muted-foreground">
                <span className="size-2 shrink-0 rounded-full bg-brand" aria-hidden />
                IA de apoyo · Tú tienes el criterio
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-full bg-brand-soft px-4 py-2 text-sm font-medium text-brand sm:flex">
            <ShieldCheck className="size-4 text-brand" aria-hidden />
            Un espacio seguro para aprender
          </div>
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <EmptyState suggestions={suggestions} onPick={send} />
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
              {messages.map((m) => (
                <MessageView
                  key={m.id}
                  message={m}
                  busy={status === "loading"}
                  onSource={setActiveSource}
                  onChoose={chooseOption}
                />
              ))}
              {status === "loading" && (
                <AssistantShell>
                  <div className="relative flex w-full max-w-sm items-center gap-3 overflow-hidden rounded-2xl border border-border bg-card/80 px-4 py-3 text-[15px] text-muted-foreground shadow-sm">
                    {/* Animación de la nube voladora */}
                    <div className="relative flex h-10 w-16 shrink-0 items-center justify-center">
                      {/* Estela de viento */}
                      <span
                        className="absolute left-0 top-1/2 h-0.5 w-4 -translate-y-1/2 animate-pulse rounded-full bg-amber-300/70"
                        aria-hidden
                      />
                      <span
                        className="absolute left-1 bottom-2 h-0.5 w-3 animate-pulse rounded-full bg-amber-200/70 [animation-delay:150ms]"
                        aria-hidden
                      />

                      {/* Personaje + Nube flotando */}
                      <div className="animate-bounce [animation-duration:1.4s]">
                        <svg
                          viewBox="0 0 64 48"
                          className="h-10 w-12 drop-shadow-sm"
                          fill="none"
                          xmlns="http://www.w3.org/2000/svg"
                          aria-hidden
                        >
                          {/* Cabello / silueta estilo Goku */}
                          <path
                            d="M28 8 L32 3 L35 9 L40 5 L38 11 L43 12 L37 15 L31 14 L25 16 L27 11 L22 9 Z"
                            fill="#1E1B18"
                          />
                          {/* Cabeza */}
                          <circle cx="33" cy="17" r="4.5" fill="#F6C9A0" />
                          {/* Gi naranja */}
                          <path
                            d="M28 22 C28 20, 38 20, 38 22 L40 30 L26 30 Z"
                            fill="#F97316"
                          />
                          {/* Cinturón azul */}
                          <rect x="27" y="27" width="12" height="2.2" rx="1" fill="#1D4ED8" />
                          {/* Báculo sagrado */}
                          <line
                            x1="23"
                            y1="25"
                            x2="41"
                            y2="14"
                            stroke="#DC2626"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                          />

                          {/* Nube Voladora (Kinto'un) */}
                          <path
                            d="M14 37 C10 37, 8 33, 12 30 C13 26, 18 25, 22 27 C25 24, 31 24, 35 27 C40 25, 46 27, 47 31 C52 31, 54 36, 49 38 C46 40, 19 40, 14 37 Z"
                            fill="#FACC15"
                            stroke="#EAB308"
                            strokeWidth="1.5"
                          />
                          <path
                            d="M18 35 C22 36, 38 36, 44 34"
                            stroke="#FEF08A"
                            strokeWidth="2"
                            strokeLinecap="round"
                          />
                        </svg>
                      </div>
                    </div>

                    {/* Texto + puntos */}
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-foreground">
                        Buscando respuesta...
                      </span>
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        Consultando fuentes
                        <span className="inline-flex gap-0.5" aria-hidden>
                          <span className="size-1 animate-bounce rounded-full bg-amber-500 [animation-delay:-0.3s]" />
                          <span className="size-1 animate-bounce rounded-full bg-amber-500 [animation-delay:-0.15s]" />
                          <span className="size-1 animate-bounce rounded-full bg-amber-500" />
                        </span>
                      </span>
                    </div>
                  </div>
                </AssistantShell>
              )}
            </div>
          )}
        </div>

        <div className="px-4 pb-4 pt-2">
          <form
            onSubmit={onSubmit}
            className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-full border border-border bg-card py-2 pl-6 pr-2 shadow-lift focus-within:border-brand"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escribe tu consulta aquí..."
              aria-label="Escribe tu consulta"
              className="min-w-0 flex-1 bg-transparent py-2 text-base outline-hidden placeholder:text-muted-foreground"
            />
            <select
              value={selectedAgent}
              onChange={(e) => setSelectedAgent(e.target.value)}
              aria-label="Seleccionar agente de IA"
              className="max-w-36 shrink-0 truncate rounded-full border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium text-foreground focus:border-brand focus:outline-none sm:max-w-44"
            >
              {OPENROUTER_AGENTS.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name} {agent.isFree ? "· Gratis" : ""}
                </option>
              ))}
            </select>
            <button
              type="submit"
              aria-label="Enviar consulta"
              disabled={!hasText || status === "loading"}
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-full border-[1.5px] border-button-border text-lg transition-colors",
                hasText ? "bg-brand text-primary-foreground hover:bg-brand-deep" : "bg-muted text-muted-foreground",
              )}
            >
              ↑
            </button>
          </form>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Soy una inteligencia artificial de apoyo, no un especialista humano. Verifica siempre
            las fuentes citadas.
          </p>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 text-brand" aria-hidden />
            Tu aprendizaje, con criterio humano.
          </p>
        </div>
      </main>

      <Dialog open={activeSource !== null} onOpenChange={(open) => !open && setActiveSource(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl bg-card sm:rounded-2xl">
          <DialogHeader className="pr-6 text-left">
            <DialogTitle>Verificación de Fuente</DialogTitle>
            <DialogDescription>
              Contrasta la respuesta del asistente con la fuente antes de darla por cierta.
            </DialogDescription>
          </DialogHeader>
          {activeSource && (
            <div className="space-y-4 text-sm">
              <div>
                <p className="text-xs font-semibold tracking-wider text-muted-foreground">FUENTE</p>
                <p className="mt-1 text-base font-semibold wrap-break-word">{activeSource.name}</p>
              </div>
              {activeSource.excerpt && (
                <div>
                  <p className="text-xs font-semibold tracking-wider text-muted-foreground">
                    QUÉ PUEDES COMPROBAR
                  </p>
                  <p className="mt-1 leading-relaxed">{activeSource.excerpt}</p>
                </div>
              )}
              {activeSource.url ? (
                <a
                  href={activeSource.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-2 rounded-lg border-[1.5px] border-button-border bg-brand px-4 py-2 font-medium text-primary-foreground transition-colors hover:bg-brand-deep"
                >
                  <span className="truncate">Abrir fuente oficial</span> ↗
                </a>
              ) : (
                <p className="rounded-lg border border-border bg-muted p-3 text-muted-foreground">
                  El asistente no indicó un enlace para esta fuente. Búscala por su nombre para
                  contrastar la respuesta.
                </p>
              )}
              <p className="rounded-lg border border-warn-border bg-warn-soft p-3 text-xs leading-relaxed">
                La fuente fue sugerida por la IA y puede contener errores. Comprueba que el enlace
                existe y que respalda lo que dice la respuesta.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StatusCard({ status, turns }: { status: Status; turns: number }) {
  const view = {
    idle: {
      box: "bg-sidebar-foreground/10 border-sidebar-foreground/20 text-sidebar-foreground",
      sub: "text-sidebar-foreground/80",
      dot: "bg-highlight",
      title: "Listo para consultar",
      subtitle: turns === 0 ? "Memoria limpia (0 turnos)" : `Memoria activa: ${turns} turnos`,
    },
    loading: {
      box: "bg-warn-soft border-warn-border text-foreground",
      sub: "text-muted-foreground",
      dot: "bg-warn animate-pulse",
      title: "Procesando solicitud...",
      subtitle: `Leyendo contexto (${Math.max(turns - 1, 0)} turnos previos)`,
    },
    error: {
      box: "bg-danger-soft border-danger-border text-foreground",
      sub: "text-muted-foreground",
      dot: "bg-destructive",
      title: "Error en la solicitud",
      subtitle: "No se pudo obtener respuesta. Inténtalo de nuevo.",
    },
  }[status];

  return (
    <div
      role="status"
      className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border p-4", view.box)}
    >
      <span className={cn("mt-1.5 size-2.5 rounded-full", view.dot)} aria-hidden />
      <div>
        <p className="text-[15px] font-semibold">{view.title}</p>
        <p className={cn("text-sm", view.sub)}>{view.subtitle}</p>
        {status === "idle" && turns > 0 && (
          <p className={cn("text-xs", view.sub)}>Contexto guardado en la sesión</p>
        )}
      </div>
    </div>
  );
}

function EmptyState({
  suggestions,
  onPick,
}: {
  suggestions: Suggestion[];
  onPick: (text: string) => void;
}) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col items-center justify-center px-4 py-6 text-center sm:py-10">
      <span className="flex size-14 items-center justify-center rounded-full bg-brand text-xl text-highlight shadow-lift ring-3 ring-highlight/40">
        <Spark />
      </span>
      <h2 className="mt-4 text-2xl font-bold tracking-tight sm:mt-6 sm:text-3xl">¿Qué deseas consultar hoy?</h2>
      <p className="mt-2 max-w-3xl text-[15px] text-muted-foreground sm:mt-3 sm:text-base">
        Pregunta sobre conceptos técnicos, historia, programación o temas de la cohorte. Cada
        respuesta incluirá su fuente verificable.
      </p>
      <div className="mt-6 grid w-full grid-cols-1 gap-3 sm:mt-8 sm:grid-cols-2 sm:gap-4">
        {suggestions.map((s) => (
          <button
            key={`${s.category}-${s.question}`}
            type="button"
            onClick={() => onPick(s.question)}
            className="rounded-2xl border-[1.5px] border-button-border bg-card px-5 py-4 transition-all sm:py-6 hover:-translate-y-0.5 hover:bg-brand-soft hover:shadow-lift"
          >
            <span className="block text-base font-semibold text-brand">{s.category}</span>
            <span className="mt-1 block text-[15px] text-muted-foreground">{s.question}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function AssistantShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
      <span className="flex size-8 items-center justify-center rounded-full bg-brand text-sm text-highlight">
        <Spark />
      </span>
      <div className="min-w-0">
        <p className="mb-2 text-sm">
          <span className="font-semibold">Asistente Cohorte</span>{" "}
          <span className="text-muted-foreground">IA de apoyo</span>
        </p>
        {children}
      </div>
    </div>
  );
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: "info" | "warn" | "danger";
  title: string;
  children: React.ReactNode;
}) {
  const tones = {
    info: "border-info-border bg-info-soft",
    warn: "border-warn-border bg-warn-soft",
    danger: "border-danger-border bg-danger-soft",
  };
  return (
    <div className={cn("rounded-xl border p-4 text-[15px] leading-relaxed", tones[tone])}>
      <p className={cn("mb-1 font-semibold", tone === "info" && "text-info")}>{title}</p>
      {children}
    </div>
  );
}

function MessageView({
  message,
  busy,
  onSource,
  onChoose,
}: {
  message: ChatMessage;
  busy: boolean;
  onSource: (source: Source) => void;
  onChoose: (id: string, choice: string) => void;
}) {
  switch (message.kind) {
    case "user":
      return (
        <div className="flex justify-end">
          <p className="max-w-[80%] whitespace-pre-wrap rounded-3xl bg-bubble px-5 py-3 text-[15px]">
            {message.text}
          </p>
        </div>
      );
    case "answer":
      return (
        <AssistantShell>
          <RichText text={message.text} />
          <div className="mt-4 border-t border-border pt-3 text-sm">
            <button
              type="button"
              onClick={() => onSource(message.source)}
              className="text-left font-medium text-brand underline-offset-4 hover:underline"
            >
              📄 Fuente: {message.source.name} ↗
            </button>
            <p className="mt-1 text-xs text-muted-foreground">
              Contenido generado por IA · Contrasta siempre con la fuente oficial.
            </p>
          </div>
        </AssistantShell>
      );
    case "clarify":
      return (
        <AssistantShell>
          <ClarifyCard message={message} busy={busy} onChoose={onChoose} />
        </AssistantShell>
      );
    case "pii":
      return (
        <AssistantShell>
          <Notice tone="info" title="Consulta detenida por privacidad">
            <p>
              Tu mensaje parece contener {message.reasons.map((r) => PII_LABELS[r]).join(" y ")}.
              No se envió a la IA. Elimina los datos personales y vuelve a escribir tu consulta.
            </p>
          </Notice>
        </AssistantShell>
      );
    case "referral":
      return (
        <AssistantShell>
          <Notice tone="warn" title="Derivación humana obligatoria">
            <p>
              Esta consulta toca un tema de alto impacto (salud, calificaciones o asuntos
              personales). La IA no la responderá: la decisión corresponde a una persona
              especialista o a tu mentor.
            </p>
          </Notice>
        </AssistantShell>
      );
    case "error":
      return (
        <AssistantShell>
          <Notice tone="danger" title="Error en la solicitud">
            <p>No pudimos obtener una respuesta en este momento. Vuelve a enviar tu consulta.</p>
          </Notice>
        </AssistantShell>
      );
  }
}

const OTHER = "__otro__";

function ClarifyCard({
  message,
  busy,
  onChoose,
}: {
  message: Extract<ChatMessage, { kind: "clarify" }>;
  busy: boolean;
  onChoose: (id: string, choice: string) => void;
}) {
  const [selected, setSelected] = useState<string>(message.options[0]);
  const [custom, setCustom] = useState("");
  const done = message.chosen !== undefined;
  const choice = selected === OTHER ? custom.trim() : selected;

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-[15px] font-semibold">{message.question}</p>
      {done ? (
        <p className="mt-2 text-sm text-muted-foreground">Elegiste: {message.chosen}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <select
            aria-label="Elige una opción"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            className="w-full rounded-lg border border-input bg-card px-3 py-2 text-[15px]"
          >
            <option value={message.options[0]}>{message.options[0]}</option>
            <option value={message.options[1]}>{message.options[1]}</option>
            <option value={OTHER}>Otro:</option>
          </select>
          {selected === OTHER && (
            <input
              type="text"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="Escribe tu opción"
              aria-label="Otra opción"
              className="w-full rounded-lg border border-input bg-card px-3 py-2 text-[15px]"
            />
          )}
          <button
            type="button"
            disabled={!choice || busy}
            onClick={() => onChoose(message.id, choice)}
            className="self-start rounded-lg border-[1.5px] border-button-border bg-brand px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-brand-deep disabled:opacity-50"
          >
            Confirmar
          </button>
        </div>
      )}
    </div>
  );
}