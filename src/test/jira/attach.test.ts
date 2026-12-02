import { expect, test } from "bun:test";

import { FakeHttp } from "../connector.ts";
import { API, CREDS, call } from "./setup.ts";

test("evidence files are uploaded once to the issue through the REST API", async () => {
  const issue = {
    id: 10001,
    key: "BIG-1",
    fields: { summary: "T", status: { name: "Fazendo" }, attachment: [{ filename: "a.png", size: 3 }] },
  };
  const http = new FakeHttp().once("GET", "/issue/BIG-1", 200, issue).once("POST", "/attachments", 202, "");
  const files = [
    { name: "a.png", contentType: "image/png", base64: "cG5n" },
    { name: "b.png", contentType: "image/png", base64: "cG5n" },
    { name: "c.webm", size: 99, skipped: "too large" },
  ];
  const answer = await call(http, "tracker.attach", { issue: "BIG-1", files }, "k1");
  expect(answer).toEqual({ attached: ["a.png", "b.png"], skipped: ["c.webm: too large"] });
  const uploads = http.sent.filter((request) => request.url.includes("/attachments"));
  expect(uploads).toHaveLength(1);
  const [upload] = uploads;
  expect(upload.method).toBe("POST");
  expect(upload.url).toBe(`${API}/issue/BIG-1/attachments`);
  expect(upload.headers?.["x-atlassian-token"]).toBe("no-check");
  expect(upload.headers?.authorization).toBe(CREDS.token);
  expect(upload.parts).toEqual([{ name: "file", filename: "b.png", contentType: "image/png", base64: "cG5n" }]);
});