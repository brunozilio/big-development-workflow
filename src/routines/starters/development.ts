function pick(language: string | undefined, english: string, spanish: string, portuguese: string): string {
  const code = String(language ?? "").slice(0, 2);
  if (code === "en") return english;
  if (code === "es") return spanish;
  return portuguese;
}

export function routines({ language }: { language?: string } = {}) {
  return [
    {
      schema_version: 1,
      id: "weekly-security-sweep",
      title: pick(language, "Weekly security sweep", "Barrido de seguridad semanal", "Varredura de segurança semanal"),
      description: pick(language, "Fixes the open findings of an application every Monday.", "Corrige los hallazgos abiertos de una aplicación cada lunes.", "Corrige os achados abertos de uma aplicação toda segunda."),
      workflow: "security",
      text: "toda segunda 9h",
      cron: "0 9 * * 1",
      needs: ["application"],
      input: {},
    },
    {
      schema_version: 1,
      id: "daily-pull-requests",
      title: pick(language, "Pull requests of the day", "Pull requests del día", "Pull requests do dia"),
      description: pick(language, "Goes through the open pull requests on business days.", "Revisa los pull requests abiertos en días hábiles.", "Passa pelos pull requests abertos nos dias úteis."),
      workflow: "pull-request",
      text: "dias úteis às 10h",
      cron: "0 10 * * 1-5",
      businessDays: true,
      needs: ["application"],
      input: {},
    },
  ];
}
