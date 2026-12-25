import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("O1 production exposes only Caddy and selects the same prebuilt release for every application process", () => {
  const host = "match.example.invalid";
  const revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const { services, networks } = JSON.parse(
    execFileSync(
      "docker",
      [
        "compose",
        "--env-file",
        ".env.example",
        "-f",
        "compose.yaml",
        "-f",
        "ops/compose.prod.yaml",
        "config",
        "--format",
        "json",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, SITE_HOST: host, RELEASE_SHA: revision },
      },
    ),
  );
  assert.equal(networks.data.internal, true);
  for (const name of Object.keys(services)) {
    const service = services[name];
    if (name !== "caddy") assert.equal(service.ports?.length ?? 0, 0, name);
    if (name !== "migrate")
      assert.equal(service.restart, "unless-stopped", name);
  }
  assert.deepEqual(
    services.caddy.ports
      .map((port: { published: string }) => port.published)
      .sort(),
    ["443", "80"],
  );
  assert.equal(services.caddy.environment.SITE_ROOT, "/srv/current");
  assert.ok(
    services.caddy.volumes.some(
      (mount: { target: string; read_only: boolean }) =>
        mount.target === "/srv" && mount.read_only,
    ),
  );
  for (const name of ["api-a", "api-b", "worker", "migrate"]) {
    const service = services[name];
    assert.equal(service.image, "krikbuzz-live:" + revision);
    assert.equal(service.build, undefined);
    assert.equal(service.pull_policy, "never");
  }
  for (const name of ["api-a", "api-b"]) {
    assert.equal(services[name].environment.PUBLIC_ORIGIN, "https://" + host);
    assert.equal(services[name].environment.RELEASE_SHA, revision);
  }
});
