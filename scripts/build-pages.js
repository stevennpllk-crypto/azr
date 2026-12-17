const fs = require("node:fs/promises");
const path = require("node:path");

const root = path.join(__dirname, "..");
const output = path.join(root, "_site");
const marker = "<script>\n    const $ =";

async function build() {
  const html = await fs.readFile(path.join(root, "index.html"), "utf8");
  if (!html.includes(marker)) throw new Error("Could not locate the application script");
  await fs.rm(output, { recursive: true, force: true });
  await fs.mkdir(path.join(output, "openapi"), { recursive: true });
  await fs.writeFile(
    path.join(output, "index.html"),
    html.replace(marker, "<script>\n    window.SAHABA_STATIC_PREVIEW = true;\n    const $ ="),
  );
  await fs.copyFile(
    path.join(root, "openapi", "chatgpt-actions.yaml"),
    path.join(output, "openapi", "chatgpt-actions.yaml"),
  );
  await fs.writeFile(path.join(output, ".nojekyll"), "");
  console.log("Built standalone Pages preview in _site/");
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
