import { expect, test } from "bun:test";

import { failure } from "../connector.ts";
import { FakeHttp, creds, github } from "./helpers.ts";

test("the device flow uses the configured client and workflow scope", async () => {
  const loaded = await github();
  const auth = loaded.provider().auth;
  expect(auth.kind).toBe("device");
  expect(auth.client_id).toBe(loaded.module.config.client_id.default);
  expect(auth.device_endpoint).toBe("https://github.com/login/device/code");
  expect(auth.scopes).toContain("workflow");
});

test("a personal access token is the alternative to the device sign in", async () => {
  const listed = (await github()).alternatives("pt");
  expect(listed).toHaveLength(1);
  const [alternative] = listed;
  expect(alternative.key).toBe("api_token");
  expect(alternative.auth.kind).toBe("token");
  expect(alternative.auth.form).toBe("bearer");
  expect(alternative.auth.fields.map((field: any) => field.name)).toEqual(["token"]);
});

test("the account is the login and an unknown action is refused", async () => {
  const http = new FakeHttp().once("GET", "/user", 200, { login: "ana" });
  const loaded = await github(http);
  expect(await loaded.accounts(creds())).toEqual([{ id: "ana", label: "ana", settings: { login: "ana" } }]);
  const refused = await failure(loaded.call("tracker.issue", {}, { creds: creds(), key: "k" }));
  expect(refused.kind).toBe("permanent");
});
