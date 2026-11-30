const fs = require("node:fs");
const path = require("node:path");
const asar = require("@electron/asar");

function verify(archive) {
  const names = new Set(
    asar
      .listPackage(archive)
      .map((n) => n.replaceAll("\\", "/").replace(/^\//, "")),
  );
  const read = (name) =>
    JSON.parse(asar.extractFile(archive, path.normalize(name)));
  const visited = new Set(),
    missing = [];
  function resolve(from, name) {
    let dir = from;
    for (;;) {
      const candidate = (dir ? dir + "/" : "") + "node_modules/" + name;
      if (names.has(candidate + "/package.json")) return candidate;
      if (!dir) return null;
      const parent = path.posix.dirname(dir);
      dir = parent === "." ? "" : parent;
    }
  }
  function visit(dir) {
    if (visited.has(dir)) return;
    visited.add(dir);
    const pkg = read((dir ? dir + "/" : "") + "package.json");
    const required = new Set([
      ...Object.keys(pkg.dependencies || {}).filter(
        (n) => !(n in (pkg.optionalDependencies || {})),
      ),
      // Type declaration peers are build-time only (e.g. react-markdown).
      ...Object.keys(pkg.peerDependencies || {}).filter(
        (n) =>
          !n.startsWith("@types/") && !pkg.peerDependenciesMeta?.[n]?.optional,
      ),
    ]);
    for (const name of new Set([
      ...required,
      ...Object.keys(pkg.optionalDependencies || {}),
    ])) {
      const found = resolve(dir, name);
      if (found) visit(found);
      else if (required.has(name)) missing.push(`${pkg.name} -> ${name}`);
    }
  }
  visit("");
  if (missing.length)
    throw Error("安装包缺少必需运行依赖：\n" + missing.join("\n"));
  console.log(
    `Packaged runtime dependencies verified: ${visited.size - 1} packages`,
  );
  return visited.size - 1;
}
module.exports = async (context) => {
  const archive = path.join(context.appOutDir, "resources", "app.asar");
  if (!fs.existsSync(archive)) throw Error("未找到待检查的 app.asar");
  verify(archive);
};
module.exports.verify = verify;
if (require.main === module) {
  try {
    verify(path.resolve(process.argv[2]));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
