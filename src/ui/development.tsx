import { setHost } from "./development/host.ts";

export default async function development(host: any): Promise<void> {
  setHost(host);
  const { register } = await import("./development/register.tsx");
  register();
}
