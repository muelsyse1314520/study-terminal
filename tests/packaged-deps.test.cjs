const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const asar = require("@electron/asar");
const { verify } = require("../scripts/verify-packaged-deps.cjs");

test("成品检查拒绝缺失 peer 和传递依赖，不借用开发目录依赖", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-deps-"));
  try {
    const source = path.join(root, "app");
    async function pkg(dir, value) {
      await fs.mkdir(path.join(source, dir), { recursive: true });
      await fs.writeFile(
        path.join(source, dir, "package.json"),
        JSON.stringify(value),
      );
    }
    await pkg("", { name: "app", dependencies: { graph: "1" } });
    await pkg("node_modules/graph", {
      name: "graph",
      peerDependencies: {
        "@langchain/core": "1",
        "@types/react": "19",
        optional: "1",
      },
      peerDependenciesMeta: { optional: { optional: true } },
    });
    const missingPeer = path.join(root, "peer.asar");
    await asar.createPackage(source, missingPeer);
    assert.throws(() => verify(missingPeer), /graph -> @langchain\/core/);

    await pkg("node_modules/@langchain/core", {
      name: "core",
      dependencies: { zod: "4" },
    });
    const missingTransitive = path.join(root, "transitive.asar");
    await asar.createPackage(source, missingTransitive);
    assert.throws(() => verify(missingTransitive), /core -> zod/);

    // Nested production dependency must resolve; missing optional/types peers must not fail.
    await pkg("node_modules/@langchain/core/node_modules/zod", {
      name: "zod",
      optionalDependencies: { platformSpecific: "1" },
    });
    const complete = path.join(root, "complete.asar");
    await asar.createPackage(source, complete);
    assert.equal(verify(complete), 3);
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  }
});
