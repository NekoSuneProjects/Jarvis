import path from "node:path";
import { z } from "zod";
import { config } from "../config.js";
import type { Credentials } from "../security/credentials.js";
import { GithubIntegration } from "../integrations/github.js";
import { LocalGit } from "../integrations/git-local.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const branchName = z
  .string()
  .regex(
    /^(?!-)[A-Za-z0-9._/-]+$/,
    "Branch names may use letters, digits, '.', '_', '-' and '/'",
  );

export function createGithubPlugin(credentials: Credentials): JarvisPlugin {
  const token = credentials.source("GITHUB_TOKEN");
  const github = new GithubIntegration(token);
  const git = new LocalGit(
    config.githubCloneDir || path.join(config.filesRoot, "repos"),
    token,
  );
  const repo = z.object({ owner: z.string().min(1), repo: z.string().min(1) });
  const numbered = repo.extend({ number: z.number().int().positive() });
  const folder = z.object({
    folder: z
      .string()
      .min(1)
      .describe("Local clone folder, usually the repository name"),
  });

  return {
    id: "github",
    name: "GitHub",
    version: "0.2.0",
    configured: (tool) =>
      tool.name.startsWith("git.") ? true : github.configured,
    tools: [
      defineTool({
        name: "github.repos",
        description: "List repositories for the token user.",
        capability: "development.read",
        input: z.object({
          limit: z.number().int().min(1).max(100).default(50),
        }),
        async execute(v) {
          return github.repos(v.limit);
        },
      }),
      defineTool({
        name: "github.repo",
        description: "Read repository metadata.",
        capability: "development.read",
        input: repo,
        async execute(v) {
          return github.repo(v.owner, v.repo);
        },
      }),
      defineTool({
        name: "github.search",
        description:
          "Search GitHub repositories (GitHub search syntax, such as 'tts language:python stars:>100').",
        capability: "development.read",
        input: z.object({
          query: z.string().min(1),
          sort: z.enum(["stars", "forks", "updated"]).optional(),
          limit: z.number().int().min(1).max(100).default(20),
        }),
        async execute(v) {
          return github.searchRepos(v.query, { limit: v.limit, sort: v.sort });
        },
      }),

      // Issues
      defineTool({
        name: "github.issues",
        description: "List repository issues.",
        capability: "development.read",
        input: repo.extend({
          state: z.enum(["open", "closed", "all"]).default("open"),
        }),
        async execute(v) {
          return github.issues(v.owner, v.repo, v.state);
        },
      }),
      defineTool({
        name: "github.issue.create",
        description: "Create a repository issue.",
        capability: "development.write",
        input: repo.extend({
          title: z.string().min(1),
          body: z.string().optional(),
        }),
        async execute(v) {
          return github.createIssue(v.owner, v.repo, v.title, v.body);
        },
      }),
      defineTool({
        name: "github.issue.update",
        description:
          "Update an issue or pull request: title, body, open/close, labels or assignees.",
        capability: "development.write",
        input: numbered.extend({
          title: z.string().optional(),
          body: z.string().optional(),
          state: z.enum(["open", "closed"]).optional(),
          stateReason: z
            .enum(["completed", "not_planned", "reopened"])
            .optional(),
          labels: z.array(z.string()).optional(),
          assignees: z.array(z.string()).optional(),
        }),
        async execute(v) {
          const { owner, repo: name, number, ...changes } = v;
          return github.updateIssue(owner, name, number, changes);
        },
      }),
      defineTool({
        name: "github.issue.comment",
        description: "Comment on an issue or pull request.",
        capability: "development.write",
        input: numbered.extend({ body: z.string().min(1) }),
        async execute(v) {
          return github.comment(v.owner, v.repo, v.number, v.body);
        },
      }),
      defineTool({
        name: "github.issue.comments",
        description: "Read the comments on an issue or pull request.",
        capability: "development.read",
        input: numbered,
        async execute(v) {
          return github.comments(v.owner, v.repo, v.number);
        },
      }),

      // Pull requests
      defineTool({
        name: "github.pulls",
        description: "List repository pull requests.",
        capability: "development.read",
        input: repo.extend({
          state: z.enum(["open", "closed", "all"]).default("open"),
        }),
        async execute(v) {
          return github.pulls(v.owner, v.repo, v.state);
        },
      }),
      defineTool({
        name: "github.pull.create",
        description: "Open a pull request from a branch.",
        capability: "development.write",
        input: repo.extend({
          title: z.string().min(1),
          head: z.string().min(1).describe("Branch with the changes"),
          base: z
            .string()
            .optional()
            .describe("Target branch; default branch if left out"),
          body: z.string().optional(),
          draft: z.boolean().default(false),
        }),
        async execute(v) {
          return github.createPull(v.owner, v.repo, {
            title: v.title,
            head: v.head,
            base: v.base,
            body: v.body,
            draft: v.draft,
          });
        },
      }),
      defineTool({
        name: "github.pull.files",
        description:
          "Read the changed files and diff of a pull request, to review it.",
        capability: "development.read",
        input: numbered,
        async execute(v) {
          return github.pullFiles(v.owner, v.repo, v.number);
        },
      }),
      defineTool({
        name: "github.pull.review",
        description:
          "Submit a pull request review: approve, request changes or comment, with optional line comments.",
        capability: "development.write",
        input: numbered.extend({
          event: z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]),
          body: z.string().optional(),
          comments: z
            .array(
              z.object({
                path: z.string(),
                line: z.number().int().positive(),
                body: z.string().min(1),
              }),
            )
            .optional(),
        }),
        async execute(v) {
          return github.reviewPull(v.owner, v.repo, v.number, {
            event: v.event,
            body: v.body,
            comments: v.comments,
          });
        },
      }),

      // Actions
      defineTool({
        name: "github.actions",
        description: "List recent GitHub Actions runs.",
        capability: "development.read",
        input: repo,
        async execute(v) {
          return github.runs(v.owner, v.repo);
        },
      }),
      defineTool({
        name: "github.actions.logs",
        description:
          "Read the build logs of a GitHub Actions run: failed jobs, their error lines and the end of the log.",
        capability: "development.read",
        input: repo.extend({
          runId: z.number().int().positive(),
          jobId: z.number().int().positive().optional(),
          tail: z.number().int().min(10).max(2000).default(200),
        }),
        async execute(v) {
          return github.buildLogs(v.owner, v.repo, v.runId, {
            jobId: v.jobId,
            tail: v.tail,
          });
        },
      }),
      defineTool({
        name: "github.actions.rerun",
        description:
          "Re-run a GitHub Actions workflow run, by default only its failed jobs.",
        capability: "development.write",
        input: repo.extend({
          runId: z.number().int().positive(),
          failedOnly: z.boolean().default(true),
        }),
        async execute(v) {
          return github.rerun(v.owner, v.repo, v.runId, v.failedOnly);
        },
      }),

      // Releases
      defineTool({
        name: "github.releases",
        description: "List releases of a repository.",
        capability: "development.read",
        input: repo.extend({
          limit: z.number().int().min(1).max(100).default(10),
        }),
        async execute(v) {
          return github.releases(v.owner, v.repo, v.limit);
        },
      }),
      defineTool({
        name: "github.release.create",
        description:
          "Create a release and tag. Notes are generated when no body is given.",
        capability: "development.write",
        input: repo.extend({
          tag: z.string().min(1),
          name: z.string().optional(),
          body: z.string().optional(),
          target: z.string().optional(),
          draft: z.boolean().default(false),
          prerelease: z.boolean().default(false),
        }),
        async execute(v) {
          return github.createRelease(v.owner, v.repo, v);
        },
      }),

      // Branches and commits
      defineTool({
        name: "github.branches",
        description: "List branches of a repository.",
        capability: "development.read",
        input: repo,
        async execute(v) {
          return github.branches(v.owner, v.repo);
        },
      }),
      defineTool({
        name: "github.branch.create",
        description:
          "Create a branch on GitHub from another branch (the default branch if left out).",
        capability: "development.write",
        input: repo.extend({ branch: branchName, from: z.string().optional() }),
        async execute(v) {
          return github.createBranch(v.owner, v.repo, v.branch, v.from);
        },
      }),
      defineTool({
        name: "github.commit",
        description:
          "Commit one or more files straight to a GitHub branch without a local clone. Files can be added, changed or deleted.",
        capability: "development.write",
        input: repo.extend({
          branch: z.string().optional(),
          message: z.string().min(1),
          files: z
            .array(
              z.object({
                path: z.string().min(1),
                content: z.string().optional(),
                encoding: z.enum(["utf-8", "base64"]).default("utf-8"),
                delete: z.boolean().default(false),
              }),
            )
            .min(1)
            .max(100),
        }),
        async execute(v) {
          return github.commitFiles(v.owner, v.repo, {
            branch: v.branch,
            message: v.message,
            files: v.files,
          });
        },
      }),

      // Local clones
      defineTool({
        name: "git.repos",
        description: "List local clones in the Jarvis repositories folder.",
        capability: "development.read",
        input: z.object({}),
        async execute() {
          return git.list();
        },
      }),
      defineTool({
        name: "git.clone",
        description:
          "Clone a GitHub repository into the Jarvis repositories folder.",
        capability: "development.write",
        input: repo.extend({
          branch: branchName.optional(),
          folder: z.string().optional(),
        }),
        async execute(v) {
          return git.clone(v.owner, v.repo, {
            branch: v.branch,
            folder: v.folder,
          });
        },
      }),
      defineTool({
        name: "git.pull",
        description:
          "Pull the latest changes into a local clone (fast-forward only).",
        capability: "development.write",
        input: folder,
        async execute(v) {
          return git.pull(v.folder);
        },
      }),
      defineTool({
        name: "git.status",
        description:
          "Show the branch and uncommitted changes of a local clone.",
        capability: "development.read",
        input: folder,
        async execute(v) {
          return git.status(v.folder);
        },
      }),
      defineTool({
        name: "git.branch",
        description: "Create and switch to a new branch in a local clone.",
        capability: "development.write",
        input: folder.extend({ branch: branchName }),
        async execute(v) {
          return git.createBranch(v.folder, v.branch);
        },
      }),
      defineTool({
        name: "git.commit",
        description:
          "Commit changes in a local clone: all changes, or only the listed paths.",
        capability: "development.write",
        input: folder.extend({
          message: z.string().min(1),
          paths: z.array(z.string().min(1)).optional(),
        }),
        async execute(v) {
          return git.commit(v.folder, v.message, v.paths);
        },
      }),
      defineTool({
        name: "git.push",
        description: "Push a local clone's branch to GitHub.",
        capability: "development.write",
        input: folder.extend({ branch: branchName.optional() }),
        async execute(v) {
          return git.push(v.folder, v.branch);
        },
      }),
    ],
  };
}
