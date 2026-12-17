const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const test = require("node:test");

test("API serves the dashboard and rejects invalid emulator commands", async t => {
  const toolDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "sahaba-test-"));
  const traceFile = path.join(toolDirectory, "adb-trace.jsonl");
  const fakeAdb = path.join(toolDirectory, "adb");
  const actionKey = "a".repeat(64);
  await fs.writeFile(fakeAdb, `#!/usr/bin/env node
const args = process.argv.slice(2);
const fs = require("node:fs");
fs.appendFileSync(process.env.ADB_TRACE, JSON.stringify(args) + "\\n");
const trace = fs.readFileSync(process.env.ADB_TRACE, "utf8").split("\\n").filter(Boolean).map(line => JSON.parse(line));
if (args[0] === "connect") {
  console.log("connected to " + args[1]);
} else if (args[0] === "-s") {
  const command = args.slice(2);
  if (command[0] === "get-state") console.log("device");
  else if (command[0] === "shell" && command[1] === "getprop") console.log("1");
  else if (command[0] === "shell" && command[1] === "settings" && command[2] === "get") {
    const [, , , namespace, key] = command;
    const setting = trace.filter(call => {
      const index = call.indexOf("put");
      return index >= 0 && call[index + 1] === namespace && call[index + 2] === key;
    }).at(-1);
    console.log(setting ? setting.at(-1) : namespace === "system" ? "en-US" : "0");
  }
  else if (command[0] === "shell" && command[1] === "uiautomator") console.log("UI hierchary dumped to: /sdcard/window.xml");
  else if (command[0] === "shell" && command[1] === "cat") console.log("<hierarchy><node text=\\"Example app\\" bounds=\\"[0,0][393,852]\\" /></hierarchy>");
  else if (command[0] === "shell" && command[1] === "wm") {
    const sizes = trace.filter(call => call.includes("wm") && call.includes("size"))
      .map(call => call[call.indexOf("size") + 1]).filter(Boolean);
    console.log(sizes.at(-1) === "360x800" ? "Physical size: 393x852\\nOverride size: 360x800" : "Physical size: 393x852");
  }
  else if (command[0] === "logcat") console.log("12-17 14:40:00.000 123 456 E/AndroidRuntime: simulated test error");
  else if (command[0] === "exec-out") process.stdout.write(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  else if (command[0] === "install") console.log("Success");
  else console.log("OK");
}
`);
  await fs.chmod(fakeAdb, 0o755);
  const portProbe = net.createServer();
  await new Promise(resolve => portProbe.listen(0, "127.0.0.1", resolve));
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => portProbe.close(error => error ? reject(error) : resolve()));

  const server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      ANDROID_ADB_HOST: "127.0.0.1:5555",
      CHATGPT_API_KEY: actionKey,
      PUBLIC_URL: "https://lab.example.test",
      ADB_TRACE: traceFile,
      PATH: `${toolDirectory}:${process.env.PATH}`,
    },
    stdio: "ignore",
  });
  t.after(async () => {
    if (server.exitCode === null) {
      server.kill("SIGTERM");
      await once(server, "exit");
    }
    await fs.rm(toolDirectory, { recursive: true, force: true });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 30 && !ready; attempt++) {
    try {
      ready = (await fetch(baseUrl)).ok;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  assert.equal(ready, true, "backend should start and serve the dashboard");

  const actionSchema = await fetch(`${baseUrl}/openapi/chatgpt-actions.yaml`);
  assert.equal(actionSchema.status, 200);
  assert.match(await actionSchema.text(), /url: https:\/\/lab\.example\.test/);

  const status = await fetch(`${baseUrl}/api/status`);
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.connected, true);
  assert.equal(statusBody.chatgptActionsReady, true);
  assert.equal(statusBody.locale, "en-US");
  assert.equal(statusBody.width, 393);
  assert.equal(statusBody.height, 852);

  const unauthenticatedAction = await fetch(`${baseUrl}/api/ai/status`);
  assert.equal(unauthenticatedAction.status, 401);
  const invalidKeyAction = await fetch(`${baseUrl}/api/ai/status`, {
    headers: { authorization: "Bearer wrong-key" },
  });
  assert.equal(invalidKeyAction.status, 401);
  const actionStatus = await fetch(`${baseUrl}/api/ai/status`, {
    headers: { authorization: `Bearer ${actionKey}` },
  });
  assert.equal(actionStatus.status, 200);
  assert.equal((await actionStatus.json()).connected, true);

  const screen = await fetch(`${baseUrl}/api/ai/screen`, {
    headers: { authorization: `Bearer ${actionKey}` },
  });
  assert.equal((await screen.json()).xml.includes("Example app"), true);

  const actionTap = await fetch(`${baseUrl}/api/ai/tap`, {
    method: "POST",
    headers: { authorization: `Bearer ${actionKey}`, "content-type": "application/json" },
    body: JSON.stringify({ x: 15, y: 25 }),
  });
  assert.equal(actionTap.status, 200);

  const actionLocale = await fetch(`${baseUrl}/api/ai/locale`, {
    method: "POST",
    headers: { authorization: `Bearer ${actionKey}`, "content-type": "application/json" },
    body: JSON.stringify({ locale: "fr-FR" }),
  });
  assert.equal(actionLocale.status, 200);
  assert.equal((await actionLocale.json()).locale, "fr-FR");

  const unknownAction = await fetch(`${baseUrl}/api/ai/unlisted`, {
    headers: { authorization: `Bearer ${actionKey}` },
  });
  assert.equal(unknownAction.status, 404);

  const screenshot = await fetch(`${baseUrl}/api/screenshot`);
  assert.equal(screenshot.headers.get("content-type"), "image/png");
  assert.deepEqual([...new Uint8Array(await screenshot.arrayBuffer())], [137, 80, 78, 71, 13, 10, 26, 10]);

  const tap = await fetch(`${baseUrl}/api/tap`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ x: 10, y: 20 }),
  });
  assert.equal(tap.status, 200);
  assert.deepEqual(await tap.json(), { tapped: true, x: 10, y: 20 });

  const swipe = await fetch(`${baseUrl}/api/swipe`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ x1: 10, y1: 20, x2: 30, y2: 40, duration: 50 }),
  });
  assert.equal(swipe.status, 200);
  assert.equal((await swipe.json()).duration, 100);

  const logs = await fetch(`${baseUrl}/api/logs?level=error`);
  assert.equal((await logs.json()).logs[0].level, "error");

  const display = await fetch(`${baseUrl}/api/display`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ resolution: "360x800" }),
  });
  assert.equal(display.status, 200);
  const resizedStatus = await fetch(`${baseUrl}/api/status`);
  assert.deepEqual(
    (({ width, height }) => ({ width, height }))(await resizedStatus.json()),
    { width: 360, height: 800 },
  );

  const network = await fetch(`${baseUrl}/api/network`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: "offline" }),
  });
  assert.equal(network.status, 200);
  const offlineStatus = await fetch(`${baseUrl}/api/status`);
  assert.equal((await offlineStatus.json()).network, "offline");

  const locale = await fetch(`${baseUrl}/api/locale`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ locale: "ar-SA" }),
  });
  assert.equal(locale.status, 200);
  assert.equal((await locale.json()).locale, "ar-SA");
  const localeStatus = await fetch(`${baseUrl}/api/status`);
  assert.equal((await localeStatus.json()).locale, "ar-SA");

  const reset = await fetch(`${baseUrl}/api/reset`, { method: "POST" });
  assert.equal(reset.status, 200);
  assert.deepEqual(await reset.json(), { reset: true, rebooting: true });
  const resetStatus = await fetch(`${baseUrl}/api/status`);
  const resetStatusBody = await resetStatus.json();
  assert.equal(resetStatusBody.locale, "en-US");
  assert.equal(resetStatusBody.network, "online");

  const invalidRequests = [
    ["/api/run", { packageName: "bad;command" }],
    ["/api/tap", { x: -1, y: 1 }],
    ["/api/swipe", { x1: 0, y1: 0, x2: 10001, y2: 1 }],
    ["/api/device-action", { action: "shell" }],
    ["/api/display", { resolution: "10000x1" }],
    ["/api/network", { state: "airplane" }],
    ["/api/locale", { locale: "xx-YY" }],
  ];
  for (const [endpoint, body] of invalidRequests) {
    const response = await fetch(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400, `${endpoint} should reject invalid input`);
    assert.equal(typeof (await response.json()).error, "string");
  }

  const invalidApk = await fetch(`${baseUrl}/api/app`, {
    method: "PUT",
    headers: { "x-apk-name": "test.apk", "content-type": "application/vnd.android.package-archive" },
    body: "not an APK",
  });
  assert.equal(invalidApk.status, 400);

  const adbCalls = (await fs.readFile(traceFile, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
  assert.ok(adbCalls.some(args => args[0] === "connect" && args[1] === "127.0.0.1:5555"));
  assert.ok(adbCalls.some(args => args.includes("tap") && args.includes("10") && args.includes("20")));
  assert.ok(adbCalls.some(args => args.includes("swipe") && args.includes("100")));
  assert.ok(adbCalls.some(args => args.includes("wm") && args.includes("360x800")));
  assert.ok(adbCalls.some(args => args.includes("airplane_mode_on") && args.includes("1")));
  assert.ok(adbCalls.some(args => args.includes("system_locales") && args.includes("ar-SA")));
  assert.ok(adbCalls.some(args => args.includes("system_locales") && args.includes("en-US")));
  assert.ok(adbCalls.some(args => args.includes("reboot")));
  assert.ok(adbCalls.some(args => args.includes("uiautomator") && args.includes("dump")));
});
