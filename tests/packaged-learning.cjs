// Always run the installed artifact outside the checkout: Node's ancestor
// resolution must not be able to borrow the developer's node_modules.
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");

(async () => {
  const source = path.resolve(process.argv[2] || "release/win-unpacked");
  await fs.access(path.join(source, "Study Terminal.exe"));
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "study-packaged-"));
  // Exercise the ~ URL spelling used by Windows short paths on hosted runners.
  const isolated = path.join(temp, "RUNNER~1", "独立安装", "Study Terminal");
  try {
    let ancestor = isolated;
    for (;;) {
      assert.equal(
        await fs.access(path.join(ancestor, "node_modules")).then(
          () => true,
          () => false,
        ),
        false,
        `Packaged test cannot inherit node_modules from ${ancestor}`,
      );
      const parent = path.dirname(ancestor);
      if (parent === ancestor) break;
      ancestor = parent;
    }
    await fs.cp(source, isolated, { recursive: true });
    console.log(`Isolated packaged application: ${isolated}`);
    const env = {
      ...process.env,
      STUDY_TEST_EXE: path.join(isolated, "Study Terminal.exe"),
    };
    for (const name of Object.keys(env)) {
      if (
        ["NODE_PATH", "NODE_OPTIONS", "ELECTRON_RUN_AS_NODE"].includes(
          name.toUpperCase(),
        )
      )
        delete env[name];
    }
    const suites = [
      "composer-desktop",
      "learning-layout-desktop",
      "learning-desktop",
      "agent-desktop",
      "updates-desktop",
      "generation-control-desktop",
    ];
    for (const suite of suites) {
      console.log(`Running isolated ${suite}`);
      await new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [path.join(__dirname, suite + ".cjs")],
          {
            cwd: path.resolve(__dirname, ".."),
            env,
            windowsHide: true,
            stdio: "inherit",
          },
        );
        child.once("error", reject);
        child.once("exit", (code, signal) =>
          code === 0
            ? resolve()
            : reject(new Error(`${suite} failed (${signal || code})`)),
        );
      });
    }
    console.log(
      `Isolated packaged learning checks passed (${suites.length} suites)`,
    );
  } finally {
    // Only the unique temporary directory created above may be removed.
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith("study-packaged-"));
    await fs.rm(temp, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 500,
    });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
