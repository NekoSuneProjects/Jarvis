export interface CommitFile {
  path: string;
  /** New file content; leave out with delete:true to remove the file. */
  content?: string;
  encoding?: "utf-8" | "base64";
  delete?: boolean;
}

export interface ReviewComment {
  path: string;
  line: number;
  body: string;
  side?: "LEFT" | "RIGHT";
}

const segment = (value: string, label: string) => {
  if (!/^[A-Za-z0-9_.-]+$/.test(value))
    throw new Error(`Invalid ${label}: ${value}`);
  return value;
};

/** Keeps the last lines of a long log, plus any lines GitHub marked as errors. */
export function summarizeLog(text: string, tail = 200) {
  const lines = text.split(/\r?\n/);
  const errors = lines
    .filter((line) => line.includes("##[error]"))
    .map((line) => line.replace(/^\S+Z\s/, ""))
    .slice(-30);
  return {
    totalLines: lines.length,
    errors,
    tail: lines
      .slice(-tail)
      .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s/, ""))
      .join("\n"),
  };
}

export class GithubIntegration {
  constructor(
    private readonly token: () => string,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  get configured() {
    return Boolean(this.token());
  }

  private async send(
    path: string,
    init: RequestInit = {},
    accept = "application/vnd.github+json",
  ): Promise<Response> {
    if (!this.token()) throw new Error("GitHub token is not configured");
    const response = await this.fetchImpl(`https://api.github.com${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${this.token()}`,
        accept,
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "NekoSuneJarvis/0.1",
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
      throw new Error(
        `GitHub HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`,
      );
    return response;
  }

  private async request(path: string, init: RequestInit = {}): Promise<any> {
    const response = await this.send(path, init);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  private post(path: string, body: unknown, method = "POST") {
    return this.request(path, { method, body: JSON.stringify(body) });
  }

  private repoPath(owner: string, name: string) {
    return `/repos/${segment(owner, "owner")}/${segment(name, "repository")}`;
  }

  // Repositories
  async repos(limit = 50) {
    return this.request(`/user/repos?sort=updated&per_page=${limit}`);
  }
  async repo(owner: string, name: string) {
    return this.request(this.repoPath(owner, name));
  }
  async searchRepos(
    query: string,
    options: { limit?: number; sort?: "stars" | "forks" | "updated" } = {},
  ) {
    const params = new URLSearchParams({
      q: query,
      per_page: String(options.limit ?? 20),
    });
    if (options.sort) params.set("sort", options.sort);
    const body = await this.request(`/search/repositories?${params}`);
    return {
      total: body.total_count,
      repositories: (body.items as any[]).map((repo) => ({
        fullName: repo.full_name,
        description: repo.description,
        stars: repo.stargazers_count,
        language: repo.language,
        updatedAt: repo.updated_at,
        url: repo.html_url,
        private: repo.private,
      })),
    };
  }

  // Issues
  async issues(owner: string, name: string, state = "open") {
    return this.request(
      `${this.repoPath(owner, name)}/issues?state=${state}&per_page=50`,
    );
  }
  async createIssue(owner: string, name: string, title: string, body?: string) {
    return this.post(`${this.repoPath(owner, name)}/issues`, { title, body });
  }
  async updateIssue(
    owner: string,
    name: string,
    number: number,
    changes: {
      title?: string;
      body?: string;
      state?: "open" | "closed";
      stateReason?: "completed" | "not_planned" | "reopened";
      labels?: string[];
      assignees?: string[];
    },
  ) {
    const { stateReason, ...rest } = changes;
    return this.post(
      `${this.repoPath(owner, name)}/issues/${number}`,
      { ...rest, state_reason: stateReason },
      "PATCH",
    );
  }
  async comment(owner: string, name: string, number: number, body: string) {
    return this.post(
      `${this.repoPath(owner, name)}/issues/${number}/comments`,
      { body },
    );
  }
  async comments(owner: string, name: string, number: number) {
    return this.request(
      `${this.repoPath(owner, name)}/issues/${number}/comments?per_page=100`,
    );
  }

  // Pull requests
  async pulls(owner: string, name: string, state = "open") {
    return this.request(
      `${this.repoPath(owner, name)}/pulls?state=${state}&per_page=50`,
    );
  }
  async createPull(
    owner: string,
    name: string,
    pull: {
      title: string;
      head: string;
      base?: string;
      body?: string;
      draft?: boolean;
    },
  ) {
    return (async () => {
      const base = pull.base ?? (await this.repo(owner, name)).default_branch;
      return this.post(`${this.repoPath(owner, name)}/pulls`, {
        ...pull,
        base,
      });
    })();
  }
  async pullFiles(
    owner: string,
    name: string,
    number: number,
    maxPatch = 4000,
  ) {
    const files = (await this.request(
      `${this.repoPath(owner, name)}/pulls/${number}/files?per_page=100`,
    )) as any[];
    return files.map((file) => ({
      path: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      patch:
        typeof file.patch === "string" ? file.patch.slice(0, maxPatch) : null,
      patchTruncated:
        typeof file.patch === "string" && file.patch.length > maxPatch,
    }));
  }
  async reviewPull(
    owner: string,
    name: string,
    number: number,
    review: {
      event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
      body?: string;
      comments?: ReviewComment[];
    },
  ) {
    return this.post(`${this.repoPath(owner, name)}/pulls/${number}/reviews`, {
      event: review.event,
      body: review.body,
      comments: review.comments?.map((comment) => ({
        ...comment,
        side: comment.side ?? "RIGHT",
      })),
    });
  }

  // Actions
  async runs(owner: string, name: string) {
    return this.request(
      `${this.repoPath(owner, name)}/actions/runs?per_page=20`,
    );
  }
  async jobs(owner: string, name: string, runId: number) {
    const body = await this.request(
      `${this.repoPath(owner, name)}/actions/runs/${runId}/jobs?per_page=100`,
    );
    return (body.jobs as any[]).map((job) => ({
      id: job.id,
      name: job.name,
      status: job.status,
      conclusion: job.conclusion,
      failedSteps: (job.steps ?? [])
        .filter((step: any) => step.conclusion === "failure")
        .map((step: any) => step.name),
    }));
  }
  /** Logs of a run's failed jobs (or one job), trimmed to the end and the error lines. */
  async buildLogs(
    owner: string,
    name: string,
    runId: number,
    options: { jobId?: number; tail?: number } = {},
  ) {
    const jobs = await this.jobs(owner, name, runId);
    const chosen = options.jobId
      ? jobs.filter((job) => job.id === options.jobId)
      : jobs.filter((job) => job.conclusion === "failure").length
        ? jobs.filter((job) => job.conclusion === "failure")
        : jobs.slice(-1);
    const out = [];
    for (const job of chosen.slice(0, 5)) {
      // GitHub answers with a redirect to a short-lived log URL; fetch drops the token on that hop.
      const response = await this.send(
        `${this.repoPath(owner, name)}/actions/jobs/${job.id}/logs`,
        {},
        "text/plain",
      );
      out.push({
        ...job,
        ...summarizeLog(await response.text(), options.tail ?? 200),
      });
    }
    return { runId, jobs: out };
  }
  async rerun(owner: string, name: string, runId: number, failedOnly = true) {
    await this.post(
      `${this.repoPath(owner, name)}/actions/runs/${runId}/${failedOnly ? "rerun-failed-jobs" : "rerun"}`,
      {},
    );
    return { ok: true, runId, failedOnly };
  }

  // Releases
  async releases(owner: string, name: string, limit = 10) {
    return this.request(
      `${this.repoPath(owner, name)}/releases?per_page=${limit}`,
    );
  }
  async createRelease(
    owner: string,
    name: string,
    release: {
      tag: string;
      name?: string;
      body?: string;
      target?: string;
      draft?: boolean;
      prerelease?: boolean;
      generateNotes?: boolean;
    },
  ) {
    return this.post(`${this.repoPath(owner, name)}/releases`, {
      tag_name: release.tag,
      name: release.name,
      body: release.body,
      target_commitish: release.target,
      draft: release.draft ?? false,
      prerelease: release.prerelease ?? false,
      generate_release_notes: release.generateNotes ?? !release.body,
    });
  }

  // Branches and commits
  async branches(owner: string, name: string) {
    const rows = (await this.request(
      `${this.repoPath(owner, name)}/branches?per_page=100`,
    )) as any[];
    return rows.map((branch) => ({
      name: branch.name,
      sha: branch.commit.sha,
      protected: branch.protected,
    }));
  }
  private async headSha(
    owner: string,
    name: string,
    branch: string,
  ): Promise<string> {
    const ref = await this.request(
      `${this.repoPath(owner, name)}/git/ref/heads/${encodeURIComponent(branch)}`,
    );
    return ref.object.sha;
  }
  async createBranch(
    owner: string,
    name: string,
    branch: string,
    from?: string,
  ) {
    const base = from ?? (await this.repo(owner, name)).default_branch;
    const sha = await this.headSha(owner, name, base);
    await this.post(`${this.repoPath(owner, name)}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha,
    });
    return { branch, from: base, sha };
  }
  /** Commits several files in one commit without a local clone. */
  async commitFiles(
    owner: string,
    name: string,
    commit: { branch?: string; message: string; files: CommitFile[] },
  ) {
    if (!commit.files.length) throw new Error("No files to commit");
    for (const file of commit.files) {
      if (
        !file.path ||
        file.path.startsWith("/") ||
        file.path.split("/").includes("..")
      )
        throw new Error(`Invalid path: ${file.path}`);
    }
    const repoPath = this.repoPath(owner, name);
    const branch =
      commit.branch ?? (await this.repo(owner, name)).default_branch;
    const parent = await this.headSha(owner, name, branch);
    const parentCommit = await this.request(
      `${repoPath}/git/commits/${parent}`,
    );
    const tree = [];
    for (const file of commit.files) {
      if (file.delete) {
        tree.push({ path: file.path, mode: "100644", type: "blob", sha: null });
      } else if (file.encoding === "base64") {
        const blob = await this.post(`${repoPath}/git/blobs`, {
          content: file.content ?? "",
          encoding: "base64",
        });
        tree.push({
          path: file.path,
          mode: "100644",
          type: "blob",
          sha: blob.sha,
        });
      } else {
        tree.push({
          path: file.path,
          mode: "100644",
          type: "blob",
          content: file.content ?? "",
        });
      }
    }
    const newTree = await this.post(`${repoPath}/git/trees`, {
      base_tree: parentCommit.tree.sha,
      tree,
    });
    const created = await this.post(`${repoPath}/git/commits`, {
      message: commit.message,
      tree: newTree.sha,
      parents: [parent],
    });
    await this.post(
      `${repoPath}/git/refs/heads/${encodeURIComponent(branch)}`,
      { sha: created.sha },
      "PATCH",
    );
    return {
      branch,
      sha: created.sha,
      url: created.html_url,
      files: commit.files.length,
    };
  }
  searchRepositories(query: string, limit = 20) {
    return this.request(
      `/search/repositories?q=${encodeURIComponent(query)}&per_page=${limit}`,
    );
  }
  commentIssue(owner: string, name: string, number: number, body: string) {
    return this.request(`/repos/${owner}/${name}/issues/${number}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  }
  pull(owner: string, name: string, number: number) {
    return this.request(`/repos/${owner}/${name}/pulls/${number}`);
  }
  reviews(owner: string, name: string, number: number) {
    return this.request(`/repos/${owner}/${name}/pulls/${number}/reviews`);
  }
  createReview(
    owner: string,
    name: string,
    number: number,
    body: string,
    event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
  ) {
    return this.request(`/repos/${owner}/${name}/pulls/${number}/reviews`, {
      method: "POST",
      body: JSON.stringify({ body, event }),
    });
  }
  workflowRun(owner: string, name: string, runId: number) {
    return this.request(`/repos/${owner}/${name}/actions/runs/${runId}`);
  }
  workflowJobs(owner: string, name: string, runId: number) {
    return this.request(`/repos/${owner}/${name}/actions/runs/${runId}/jobs`);
  }
  rerunWorkflow(owner: string, name: string, runId: number) {
    return this.request(`/repos/${owner}/${name}/actions/runs/${runId}/rerun`, {
      method: "POST",
    });
  }
  async workflowLogs(owner: string, name: string, runId: number) {
    if (!this.token()) throw new Error("GitHub token is not configured");
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${name}/actions/runs/${runId}/logs`,
      {
        headers: {
          authorization: `Bearer ${this.token()}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
        },
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok)
      throw new Error(
        `GitHub logs HTTP ${response.status}: ${await response.text()}`,
      );
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      format: "zip",
      base64: buffer.toString("base64"),
      bytes: buffer.length,
    };
  }
}
