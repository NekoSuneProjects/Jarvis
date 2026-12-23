import { execFileSync } from "node:child_process";

/**
 * Keeps the vault's master key in the operating system's protected storage instead of a
 * plain file: Windows DPAPI (tied to the signed-in Windows user) or the Linux Secret
 * Service (GNOME Keyring, KWallet) through secret-tool.
 */
export interface KeyProtector {
  readonly name: string;
  /** Returns data only this user on this machine can turn back into the key. */
  protect(key: Buffer): Buffer;
  unprotect(data: Buffer): Buffer;
}

const run = (command: string, args: string[], input?: string) =>
  execFileSync(command, args, { input, encoding: "utf8", windowsHide: true, stdio: ["pipe", "pipe", "pipe"], timeout: 20000 }).trim();

/** Windows DPAPI through PowerShell. The key travels over stdin, never on a command line. */
export const dpapi: KeyProtector = {
  name: "Windows DPAPI",
  protect(key) {
    const script =
      "Add-Type -AssemblyName System.Security;" +
      "$in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());" +
      "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($in,$null,'CurrentUser'))";
    return Buffer.from(run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], key.toString("base64")), "base64");
  },
  unprotect(data) {
    const script =
      "Add-Type -AssemblyName System.Security;" +
      "$in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());" +
      "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($in,$null,'CurrentUser'))";
    return Buffer.from(run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], data.toString("base64")), "base64");
  }
};

/**
 * The Linux Secret Service. The key is stored there; the file only records which entry
 * holds it, so the file alone is useless.
 */
export const secretService: KeyProtector = {
  name: "Linux Secret Service",
  protect(key) {
    const account = `vault-${Date.now()}`;
    run("secret-tool", ["store", "--label=NekoSune Jarvis vault key", "service", "nekosune-jarvis", "account", account], key.toString("base64"));
    return Buffer.from(`secret-service:${account}`);
  },
  unprotect(data) {
    const reference = data.toString("utf8");
    if (!reference.startsWith("secret-service:")) throw new Error("Not a Secret Service reference");
    const value = run("secret-tool", ["lookup", "service", "nekosune-jarvis", "account", reference.slice("secret-service:".length)]);
    if (!value) throw new Error("The vault key is missing from the Secret Service");
    return Buffer.from(value, "base64");
  }
};

export function osKeyProtector(platform = process.platform): KeyProtector {
  if (platform === "win32") return dpapi;
  if (platform === "linux") return secretService;
  throw new Error(`JARVIS_KEY_STORE=os is not supported on ${platform} yet; use file or JARVIS_SECRET_KEY`);
}
