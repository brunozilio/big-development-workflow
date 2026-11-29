import { type Creds, FakeHttp, type Language, type Loaded, checkedCall, connector, creds, guarded } from "../connector.ts";

export const LOGIN_CLIENT_ID = "arn:aws:signin:::devtools/same-device";

export const NOW = 1000;

export const PT: Language = "pt";

export const aws = (http: FakeHttp = new FakeHttp(), given?: Creds): Promise<Loaded> => connector("aws", { http, creds: given });

export const ssoCreds = (): Creds => creds("sso-at", { region: "eu-west-1" });

export function consoleCreds(): Creds {
  const keys = { accessKeyId: "ASIA1", secretAccessKey: "sk", sessionToken: "st", accountId: "123456789012", expiresAt: "2100-01-01T00:00:00Z" };
  return creds(JSON.stringify(keys), { region: "us-east-1" });
}

export async function checked(http: FakeHttp, given: Creds, action: string, args: Record<string, unknown> = {}) {
  return checkedCall(await aws(http, given), action, args);
}

export const ran = <T>(run: () => T) => guarded(run);

export const header = (headers: Record<string, string> | undefined, name: string) =>
  Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];

export const bodyOf = (http: FakeHttp, at: number) => JSON.parse(http.sent[at].body ?? "null");
