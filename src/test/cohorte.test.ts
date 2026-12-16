import { describe, expect, it } from "vitest";

import { detectPII, isSensitive, parseAssistantReply, parseBlocks, parseInline } from "@/lib/cohorte";

describe("protección de datos privados", () => {
  it("detiene correos electrónicos", () => {
    expect(detectPII("escríbeme a ana.perez@correo.com")).toContain("correo");
  });
  it("detiene números de 7 a 12 dígitos y deja pasar los cortos", () => {
    expect(detectPII("mi número es 3001234567")).toContain("numero");
    expect(detectPII("1234567")).toContain("numero");
    expect(detectPII("¿Qué pasó en 1989?")).toEqual([]);
  });
  it.each(["password", "contraseña", "clave", "token", "api_key", "cédula"])(
    "detiene la palabra %s",
    (word) => {
      expect(detectPII(`esta es mi ${word} de acceso`)).toContain("credencial");
    },
  );
  it("deja pasar una consulta normal", () => {
    expect(detectPII("¿Cómo funciona la técnica RAG?")).toEqual([]);
  });
});

describe("derivación humana", () => {
  it.each([
    "salud",
    "enfermo",
    "médico",
    "dolor",
    "fiebre",
    "medicamento",
    "nota",
    "calificación",
    "depresión",
    "ansiedad",
    "personal",
  ])("deriva consultas con la palabra %s", (word) => {
    expect(isSensitive(`Tengo una duda sobre ${word} hoy`)).toBe(true);
  });
  it("no deriva consultas técnicas", () => {
    expect(isSensitive("¿Cómo anotar tipos en TypeScript para una persona nueva?")).toBe(false);
  });
});

describe("respuesta del asistente", () => {
  it("reconoce una petición de aclaración con sus 2 opciones", () => {
    const reply = parseAssistantReply(
      "ACLARACION: ¿Te refieres al lenguaje o a la isla?\nOPCIONES: [Java, el lenguaje] | [Java, la isla]",
    );
    expect(reply).toEqual({
      kind: "clarify",
      question: "¿Te refieres al lenguaje o a la isla?",
      options: ["Java, el lenguaje", "Java, la isla"],
    });
  });
  it("separa la fuente del texto de la respuesta", () => {
    const reply = parseAssistantReply(
      "La primera web se publicó en **1991**.\n\nFUENTE: CERN\nURL: https://home.cern/science/computing/birth-web\nEXTRACTO: Historia del nacimiento de la web.",
    );
    expect(reply).toEqual({
      kind: "answer",
      text: "La primera web se publicó en **1991**.",
      source: {
        name: "CERN",
        url: "https://home.cern/science/computing/birth-web",
        excerpt: "Historia del nacimiento de la web.",
      },
    });
  });
  it("descarta enlaces que no son web", () => {
    const reply = parseAssistantReply("Hola.\nFUENTE: X\nURL: javascript:alert(1)");
    expect(reply.kind === "answer" && reply.source.url).toBeNull();
  });
});

describe("formato del texto", () => {
  it("convierte negritas y cursivas sin dejar asteriscos", () => {
    expect(parseInline("Es **clave** y *útil*.")).toEqual([
      { type: "text", text: "Es " },
      { type: "strong", text: "clave" },
      { type: "text", text: " y " },
      { type: "em", text: "útil" },
      { type: "text", text: "." },
    ]);
  });
  it("agrupa las líneas con - o * en una lista", () => {
    const blocks = parseBlocks("Pasos:\n- uno\n* dos");
    expect(blocks.map((b) => b.type)).toEqual(["p", "ul"]);
    expect(blocks[1]?.type === "ul" && blocks[1].items.length).toBe(2);
  });
});
