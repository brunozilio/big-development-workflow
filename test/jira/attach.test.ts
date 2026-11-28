import { expect, test } from "bun:test";

import { FakeHttp, checkedCall, connector } from "../connector.ts";
import { session } from "./fake.ts";
import { CREDS } from "./setup.ts";

test("evidence files are uploaded once to the issue through the REST API", async () => {
  const issue = {
    id: 10001,
    key: "BIG-1",
    fields: { summary: "T", status: { name: "Fazendo" }, attachment: [{ filename: "a.png", size: 3 }] },
  };
  const fake = session([issue]);
  const http = new FakeHttp().once("POST", "/attachments", 202, "");
  const loaded = await connector("jira", { mcp: fake.mcp, http, creds: CREDS });
  const files = [
    { name: "a.png", contentType: "image/png", base64: "cG5n" },
    { name: "b.png", contentType: "image/png", base64: "cG5n" },
    { name: "c.webm", size: 99, skipped: "too large" },
  ];
  const answer = await checkedCall(loaded, "tracker.attach", { issue: "BIG-1", files }, { key: "k1" });
  expect(answer).toEqual({ attached: ["a.png", "b.png"], skipped: ["c.webm: too large"] });
  const uploads = http.sent.filter((request) => request.url.includes("/attachments"));
  expect(uploads).toHaveLength(1);
  const [upload] = uploads;
  expect(upload.method).toBe("POST");
  expect(upload.url).toBe("https://api.atlassian.com/ex/jira/cloud1/rest/api/3/issue/BIG-1/attachments");
  expect(upload.headers?.["x-atlassian-token"]).toBe("no-check");
  expect(upload.headers?.authorization).toBe("Bearer at");
  expect(upload.parts).toEqual([{ name: "file", filename: "b.png", contentType: "image/png", base64: "cG5n" }]);
});
