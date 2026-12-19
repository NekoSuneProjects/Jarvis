import fs from "node:fs/promises";
import path from "node:path";
import { runProcess } from "../utils/process.js";

const NAME = /^[A-Za-z0-9_.-]+$/;

/**
 * Local clones for clone, pull, commit and push. The token is given to git
 * through the environment for each command, so it never lands in .git/config
 * or on a command line other processes can read.
 */
export class LocalGit {
  constructor(
    private readonly root: string,
    private readonly token: () => string,
  ) {}

  private auth(): Record<string, string> {
    const token = this.token();
    if (!token) return {};
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    return {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
      GIT_TERMINAL_PROMPT: "0",
    };
  }

  private async git(args: string[], cwd?: string, timeoutMs = 120000) {
    const result = await runProcess("git", args, {
      cwd,
      timeoutMs,
      env: this.auth(),
    });
    if (result.code !== 0)
      throw new Error(
        (result.stderr || result.stdout).trim() || `git ${args[0]} failed`,
      );
    return (result.stdout + result.stderr).trim();
  }

  dir(name: string): string {
    if (!NAME.test(name) || name === "." || name === "..")
      throw new Error(`Invalid repository folder: ${name}`);
    return path.join(path.resolve(this.root), name);
  }

  private async existing(name: string): Promise<string> {
    const dir = this.dir(name);
    try {
      await fs.access(path.join(dir, ".git"));
    } catch {
      throw new Error(`No local clone named ${name}. Clone it first.`);
    }
    return dir;
  }

  async list() {
    await fs.mkdir(path.resolve(this.root), { recursive: true });
    const entries = await fs.readdir(path.resolve(this.root), {
      withFileTypes: true,
    });
    const out = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        await fs.access(path.join(this.root, entry.name, ".git"));
        out.push({
          name: entry.name,
          path: path.join(path.resolve(this.root), entry.name),
        });
      } catch {
        // not a repository
      }
    }
    return out;
  }

  async clone(
    owner: string,
    repo: string,
    options: { folder?: string; branch?: string } = {},
  ) {
    if (!NAME.test(owner) || !NAME.test(repo))
      throw new Error("Invalid owner or repository name");
    const folder = options.folder ?? repo;
    const dir = this.dir(folder);
    await fs.mkdir(path.resolve(this.root), { recursive: true });
    const args = ["clone", "--quiet"];
    if (options.branch) args.push("--branch", options.branch);
    args.push("--", `https://github.com/${owner}/${repo}.git`, dir);
    await this.git(args, undefined, 600000);
    return { folder, path: dir };
  }

  async pull(name: string) {
    const dir = await this.existing(name);
    return { folder: name, output: await this.git(["pull", "--ff-only"], dir) };
  }

  async status(name: string) {
    const dir = await this.existing(name);
    const out = await this.git(["status", "--porcelain=v1", "--branch"], dir);
    const [branchLine, ...changes] = out.split(/\r?\n/);
    return {
      folder: name,
      branch: branchLine?.replace(/^## /, "") ?? "",
      changes: changes.filter(Boolean),
    };
  }

  async createBranch(name: string, branch: string) {
    const dir = await this.existing(name);
    await this.git(["switch", "-c", branch], dir);
    return { folder: name, branch };
  }

  async commit(name: string, message: string, paths?: string[]) {
    const dir = await this.existing(name);
    if (paths?.length) {
      for (const file of paths) {
        const resolved = path.resolve(dir, file);
        if (!resolved.startsWith(dir + path.sep))
          throw new Error(`Path is outside the repository: ${file}`);
      }
      await this.git(["add", "--", ...paths], dir);
    } else {
      await this.git(["add", "--all"], dir);
    }
    const output = await this.git(["commit", "--message", message], dir);
    const sha = await this.git(["rev-parse", "HEAD"], dir);
    return { folder: name, sha, output };
  }

  async push(name: string, branch?: string) {
    const dir = await this.existing(name);
    const current =
      branch ?? (await this.git(["rev-parse", "--abbrev-ref", "HEAD"], dir));
    if (current.startsWith("-")) throw new Error("Invalid branch name");
    return {
      folder: name,
      branch: current,
      output: await this.git(
        ["push", "--set-upstream", "origin", current],
        dir,
      ),
    };
  }
}
