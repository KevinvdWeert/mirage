import assert from "node:assert/strict";
import { test } from "node:test";
import { localService, logFolder } from "./blue-sensor";

test("the sensor only passes traffic on to this computer", () => {
  assert.equal(localService("3000"), "http://127.0.0.1:3000");
  assert.equal(localService(" localhost:8080 "), "http://localhost:8080");
  assert.equal(localService("https://127.0.0.1:8443"), "https://127.0.0.1:8443");
  for (const value of ["", "example.com:80", "http://10.0.0.1:80", "127.0.0.1", "http://a@127.0.0.1:80", "127.0.0.1:80/x", "127.0.0.1.evil.test:80", "file://127.0.0.1:1", "18080", 3000, null]) {
    assert.throws(() => localService(value), /this computer|sensor itself/, String(value));
  }
});

test("a log folder has to exist and be a full path", async () => {
  assert.equal(await logFolder(""), "");
  assert.equal(await logFolder("/tmp/"), "/tmp/");
  for (const value of ["logs", "/does/not/exist", "/etc/passwd", "/tmp:/etc", 5]) await assert.rejects(logFolder(value), /log folder/);
});
