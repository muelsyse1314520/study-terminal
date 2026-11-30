const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { finished } = require("node:stream/promises");
const asar = require("@electron/asar");
const { verify } = require("../scripts/verify-packaged-deps.cjs");

async function createArchive(source, destination) {
  // ASAR 3.x resolves with the output stream; it has not necessarily finished.
  const output = await asar.createPackage(source, destination);
  await finished(output, { cleanup: true });
}

for (const slowWrites of [false, true]) {
  test(`成品检查拒绝缺失 peer 和传递依赖，不借用开发目录依赖${slowWrites ? "（慢速写入）" : ""}`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-deps-"));
    const outputs = [];
    if (slowWrites) {
      // The pinned ASAR writer queues its final writes before returning the stream.
      // Delay actual writes to reproduce reading the archive before it is complete.
      const diskFs = require("@electron/asar/lib/wrapped-fs").default;
      const createWriteStream = diskFs.createWriteStream;
      t.mock.method(diskFs, "createWriteStream", (...args) => {
        const output = createWriteStream(...args);
        outputs.push(output);
        for (const method of ["_write", "_writev"]) {
          const original = output[method];
          if (typeof original === "function") {
            output[method] = function (...writeArgs) {
              setTimeout(() => original.apply(this, writeArgs), 30);
            };
          }
        }
        return output;
      });
    }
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
      await createArchive(source, missingPeer);
      assert.throws(() => verify(missingPeer), /graph -> @langchain\/core/);

      await pkg("node_modules/@langchain/core", {
        name: "core",
        dependencies: { zod: "4" },
      });
      const missingTransitive = path.join(root, "transitive.asar");
      await createArchive(source, missingTransitive);
      assert.throws(() => verify(missingTransitive), /core -> zod/);

      // Nested production dependency must resolve; missing optional/types peers must not fail.
      await pkg("node_modules/@langchain/core/node_modules/zod", {
        name: "zod",
        optionalDependencies: { platformSpecific: "1" },
      });
      const complete = path.join(root, "complete.asar");
      await createArchive(source, complete);
      assert.equal(verify(complete), 3);
    } finally {
      await Promise.allSettled(
        outputs.map((output) => finished(output, { cleanup: true })),
      );
      assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
      await fs.rm(root, { recursive: true, force: true });
    }
  });
}
