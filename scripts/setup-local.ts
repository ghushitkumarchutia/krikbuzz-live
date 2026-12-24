import { randomBytes, createHash } from "node:crypto";
import {
  copyFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { generateVAPIDKeys } from "web-push";

if (process.env.NODE_ENV === "production") throw new Error("Local setup only");
process.umask(0o077);
mkdirSync(".local", { mode: 0o700, recursive: true });
const dir = lstatSync(".local");
if (!dir.isDirectory() || dir.mode & 0o077)
  throw new Error("Use a private .local directory");
if (!existsSync(".env"))
  copyFileSync(".env.example", ".env", constants.COPYFILE_EXCL);

function save(name: string, data: string, mounted = false) {
  const file = ".local/" + name;
  if (!existsSync(file)) {
    process.umask(mounted ? 0o222 : 0o077);
    writeFileSync(file, data + "\n", {
      flag: "wx",
      mode: mounted ? 0o444 : 0o600,
    });
    process.umask(0o077);
  }
}

function password(name: string) {
  save(name, randomBytes(32).toString("hex"), true);
  return readFileSync(".local/" + name, "utf8").trim();
}

password("pg-root");
for (const role of ["api", "owner", "worker"]) {
  const user = "krikbuzz_" + role;
  const prefix =
    "postgresql://" + user + ":" + password(role + "-password") + "@";
  save(role + "-url", prefix + "127.0.0.1:55432/krikbuzz");
  save(role + "-docker-url", prefix + "postgres:5432/krikbuzz", true);
}

const redis = password("redis-password");
const digest = createHash("sha256").update(redis).digest("hex");
save(
  "redis.acl",
  "user default off\nuser krikbuzz on #" +
    digest +
    " &krikbuzz:* +ping +hello +client|setinfo +publish +subscribe +unsubscribe",
  true,
);
save("redis-url", "redis://krikbuzz:" + redis + "@127.0.0.1:56379");
save("redis-docker-url", "redis://krikbuzz:" + redis + "@redis:6379", true);
save("openai-key", "", true);
save("vapid.json", JSON.stringify(generateVAPIDKeys()));
const keys = JSON.parse(readFileSync(".local/vapid.json", "utf8"));
save("vapid-public", keys.publicKey, true);
save("vapid-private", keys.privateKey, true);
const accounts = ["fan-one", "fan-two", "admin"].map((name) => ({
  name,
  email: name + "@example.invalid",
  role: name === "admin" ? "admin" : "fan",
  password: randomBytes(24).toString("base64url"),
}));
save("users.json", JSON.stringify(accounts, null, 2));
console.log("Local configuration ready. Existing files were preserved.");
