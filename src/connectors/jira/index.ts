import { issueNodes } from "../../native/issue.ts";
import { issueShape } from "../../ui/development/raw.ts";
import {
  type ConfigSchema,
  type Creds,
  type Language,
  type SecretPatterns,
  fail,
  json,
  optionalText,
  pick,
  send,
  setting,
  settingField,
  text,
  textAt,
  tokenAlternative,
  tokenField,
  unknownAction,
  words,
} from "sdk/connectors/index.ts";
import { type Condition, binding, labelled, options, projectOptions } from "sdk/connectors/contracts.ts";
import { conditioned, tracker } from "../../catalog.ts";
import { LABELS } from "../labels.ts";
import { items } from "sdk/connectors/mcp.ts";
import { NO_SITE, NO_SITES, NO_TENANT, apiOf, isService, projectOf, siteApi, siteUrl } from "./api.ts";

export { messages } from "./api.ts";
import { attach } from "./attach.ts";
import { linkIssues, updateIssue } from "./edit.ts";
import { fields, statuses } from "./metadata.ts";
import { schema } from "./schema.ts";
import { visibleProjects } from "./projects.ts";
import { search } from "./search.ts";
import { comment, createIssue, issue, projectOptionsPage, projects, setImpediment, transition, transitions } from "./tracker.ts";

export { poll } from "./events.ts";
export { events } from "./catalog.ts";

export const config: ConfigSchema = {
  mcp_url: { required: true, default: "https://mcp.atlassian.com/v2/mcp", description: "The Atlassian MCP server" },
  rest_gateway: { required: true, default: "https://api.atlassian.com/ex/jira", description: "The Jira REST gateway, used by service account connections and for attachments" },
  scopes: {
    required: true,
    default: "read:jira:agent-interface write:jira:agent-interface search:jira:agent-interface read:me read:account offline_access",
    description: "The OAuth scopes, separated by spaces",
  },
};

const CONDITIONS: Record<string, Condition> = {
  "tracker.transition": { arg: "expected", from: { "tracker.issue": "/result/status" }, replaced: "/result/replaced" },
  "tracker.update_issue": { arg: "expected", from: { "tracker.issue": "/result/updated" }, replaced: "/result/replaced" },
};

export function provider() {
  return {
    schema_version: 2,
    name: "Jira",
    logo: "logo.svg",
    capabilities: ["tracker"],
    auth: { kind: "loopback" },
    actions: labelled(conditioned([...tracker(), options("tracker")], CONDITIONS), LABELS),
    chooses: ["cloud_id"],
  };
}

export function secretPatterns(): SecretPatterns {
  return { prefixes: [{ name: "atlassian-api-token", prefix: "ATATT", min: 40 }] };
}

export function presentation({ language }: { language: Language }) {
  return {
    description: pick(language, "Your Atlassian account", "Tu cuenta de Atlassian", "Sua conta Atlassian"),
    group: "tracker",
    group_label: pick(language, "Tasks", "Tareas", "Tarefas"),
    button: pick(language, "Continue on Atlassian", "Continuar en Atlassian", "Continuar na Atlassian"),
    site: pick(language, "Atlassian", "de Atlassian", "da Atlassian"),
    choose_title: pick(language, "Jira site", "Sitio de Jira", "Site do Jira"),
    hidden: false,
    bindings: [binding("tracker", "application", "Jira", { multiple: true, section: pick(language, "Planning", "Planificación", "Planejamento"), order: 10 })],
  };
}

const SCOPES = "read:jira-work write:jira-work";

function serviceHelp(language: Language): string {
  return pick(
    language,
    `In admin.atlassian.com, open Directory > Service accounts, create a service account and give it the Jira app role. In each Jira space it will work in, add it to the space's people with a role that can create and edit work items. Then open the service account, choose Create credentials > API token, set the expiry (up to 365 days) and select the scopes ${SCOPES}. Copy the token: Atlassian shows it only once.`,
    `En admin.atlassian.com, abre Directorio > Cuentas de servicio, crea una cuenta de servicio y dale el rol de la app Jira. En cada espacio de Jira donde vaya a trabajar, agrégala a las personas del espacio con un rol que cree y edite elementos de trabajo. Luego abre la cuenta de servicio, elige Crear credenciales > API token, define el vencimiento (hasta 365 días) y selecciona los scopes ${SCOPES}. Copia el token: Atlassian lo muestra una sola vez.`,
    `Em admin.atlassian.com, abra Diretório > Contas de serviço, crie uma conta de serviço e dê a ela o papel do app Jira. Em cada espaço do Jira onde ela vai trabalhar, adicione-a às pessoas do espaço com um papel que crie e edite itens de trabalho. Depois abra a conta de serviço, escolha Criar credenciais > API token, defina a validade (até 365 dias) e selecione os scopes ${SCOPES}. Copie o token: a Atlassian mostra só uma vez.`,
  );
}

function serviceFields(language: Language) {
  const site = settingField(
    "site_url",
    pick(language, "Jira site", "Sitio de Jira", "Site do Jira"),
    pick(language, "The address of the site, for example https://acme.atlassian.net.", "La dirección del sitio, por ejemplo https://acme.atlassian.net.", "O endereço do site, por exemplo https://acme.atlassian.net."),
  );
  const email = tokenField(
    "email",
    pick(language, "Service account email", "Correo de la cuenta de servicio", "E-mail da conta de serviço"),
    pick(language, "The email shown in the service account details in admin.atlassian.com.", "El correo que aparece en los detalles de la cuenta de servicio en admin.atlassian.com.", "O e-mail que aparece nos detalhes da conta de serviço em admin.atlassian.com."),
    false,
  );
  const token = tokenField("token", pick(language, "Scoped API token", "API token con scopes", "API token com scopes"), serviceHelp(language), true);
  return [site, email, token];
}

export function alternatives({ language }: { language: Language }) {
  const label = pick(language, "Use a service account", "Usar una cuenta de servicio", "Usar conta de serviço");
  const site = pick(language, "Atlassian", "de Atlassian", "da Atlassian");
  const found = tokenAlternative(language, "api_token", label, site, serviceFields(language), "basic");
  return [{ ...found, auth: { ...found.auth, holder: "service" } }];
}

export const signIn = {
  name: (_, ctx) => ctx.config.mcp_url,
  begin: ({ port }, ctx) => ctx.oauth.mcp.begin({ server: ctx.config.mcp_url, port, scopes: words(ctx.config.scopes) }),
  exchange: ({ authorization, code, now }, ctx) => ctx.oauth.mcp.exchange({ server: ctx.config.mcp_url, authorization, code, now, scopes: words(ctx.config.scopes) }),
  refresh: ({ grant, now }, ctx) => ctx.oauth.mcp.refresh({ server: ctx.config.mcp_url, grant, now, scopes: words(ctx.config.scopes) }),
};

type Input = { action: string; args: Record<string, any>; creds: Creds; idempotencyKey: string };

export function call({ action, args, creds, idempotencyKey }: Input, ctx) {
  const api = apiOf(ctx, creds);
  switch (action) {
    case "tracker.create_issue":
      return createIssue(api, args, idempotencyKey);
    case "tracker.issue":
      return issue(api, text(args, "issue"));
    case "tracker.view":
      return issueNodes(issueShape(issue(api, text(args, "issue"), false)), "Jira");
    case "tracker.comment":
      return comment(api, text(args, "issue"), text(args, "body"), idempotencyKey);
    case "tracker.statuses":
      return statuses(api, projectOf(api, args), transitions);
    case "tracker.fields":
      return fields(api, args);
    case "tracker.transition":
      return transition(api, text(args, "issue"), { status: optionalText(args, "status"), category: optionalText(args, "category"), expected: optionalText(args, "expected") });
    case "tracker.schema":
      return schema(api, projectOf(api, args));
    case "tracker.set_impediment":
      return setImpediment(api, args, idempotencyKey);
    case "tracker.search":
      return search(api, args);
    case "tracker.projects":
      return projects(api, args);
    case "tracker.options":
      return projectOptions(projectOptionsPage(api, args));
    case "tracker.update_issue":
      return updateIssue(api, args);
    case "tracker.link_issues":
      return linkIssues(api, args);
    case "tracker.attach":
      return attach(api, args);
    default:
      return unknownAction(action);
  }
}

function siteId(site): string {
  const id = textAt(site, "/cloudId");
  return id === "" ? textAt(site, "/id") : id;
}

function siteLabel(site): string {
  const label = textAt(site, "/url").replace(/^(https:\/\/)+/, "").replace(/\/+$/, "");
  return label === "" ? textAt(site, "/name") : label;
}

function siteSettings(site, found: { key: string }[]) {
  const keys = found.map((project) => project.key);
  const settings: Record<string, unknown> = { cloud_id: siteId(site), site_url: textAt(site, "/url") };
  if (keys.length === 0) settings.detail = textAt(site, "/name");
  else settings.shown = { projects: keys };
  if (keys.length === 1) settings.project = keys[0];
  return settings;
}

function projectsOf(ctx, token: string, id: string) {
  try {
    return visibleProjects(siteApi(ctx, token, id));
  } catch (_) {
    return [];
  }
}

function tenantOf(ctx, site: string): string {
  if (!/^https:\/\/[^/?#\s]+$/i.test(site)) fail("permanent", NO_TENANT);
  const answer = send(ctx, { method: "GET", url: `${site}/_edge/tenant_info`, headers: { accept: "application/json" } });
  const id = answer.status === 200 ? textAt(json(answer), "/cloudId") : "";
  return id === "" ? fail("permanent", NO_TENANT) : id;
}

function serviceAccounts(ctx, creds: Creds) {
  const given = siteUrl(setting(creds, "site_url") ?? fail("permanent", NO_SITE));
  const site = /^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`;
  const id = tenantOf(ctx, site);
  const found = { cloudId: id, url: site, name: site.replace(/^https:\/\//i, "") };
  return [{ id, label: siteLabel(found), settings: siteSettings(found, visibleProjects(siteApi(ctx, creds.token, id, site))) }];
}

export function accounts({ creds }: { creds: Creds }, ctx) {
  if (isService(creds.token)) return serviceAccounts(ctx, creds);
  const answer = ctx.mcp.call({ url: ctx.config.mcp_url, token: creds.token, tool: "getAccessibleAtlassianResources", arguments: {} });
  const sites = items(answer, "resources").filter((site) => siteId(site) !== "");
  if (sites.length === 0) throw new Error(NO_SITES);
  return sites.map((site) => {
    const id = siteId(site);
    return { id, label: siteLabel(site), settings: siteSettings(site, projectsOf(ctx, creds.token, id)) };
  });
}
