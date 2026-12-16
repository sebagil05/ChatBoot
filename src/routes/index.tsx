import { createFileRoute } from "@tanstack/react-router";

import { CohorteApp } from "@/components/cohorte/CohorteApp";

const title = "cohorte. — Asistente de Conocimiento Verificable";
const description =
  "Consulta al Asistente Cohorte v1.0: una IA de apoyo que cita su fuente en cada respuesta y deja el criterio en tus manos.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CohorteApp,
});
