import { z } from "zod";
import type { Credentials } from "../security/credentials.js";
import { GithubIntegration } from "../integrations/github.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createGithubPlugin(credentials:Credentials):JarvisPlugin{
  const github=new GithubIntegration(credentials.source("GITHUB_TOKEN"));
  const repo=z.object({owner:z.string().min(1),repo:z.string().min(1)});
  return {
    id:"github",
    name:"GitHub",
    version:"0.1.0",
    configured:()=>github.configured,
    tools:[
      defineTool({name:"github.repos",description:"List repositories for the token user.",capability:"development.read",input:z.object({limit:z.number().int().min(1).max(100).default(50)}),async execute(v){return github.repos(v.limit);}}),
      defineTool({name:"github.repo",description:"Read repository metadata.",capability:"development.read",input:repo,async execute(v){return github.repo(v.owner,v.repo);}}),
      defineTool({name:"github.issues",description:"List repository issues.",capability:"development.read",input:repo.extend({state:z.enum(["open","closed","all"]).default("open")}),async execute(v){return github.issues(v.owner,v.repo,v.state);}}),
      defineTool({name:"github.pulls",description:"List repository pull requests.",capability:"development.read",input:repo.extend({state:z.enum(["open","closed","all"]).default("open")}),async execute(v){return github.pulls(v.owner,v.repo,v.state);}}),
      defineTool({name:"github.actions",description:"List recent GitHub Actions runs.",capability:"development.read",input:repo,async execute(v){return github.runs(v.owner,v.repo);}}),
      defineTool({name:"github.issue.create",description:"Create a repository issue.",capability:"development.write",input:repo.extend({title:z.string().min(1),body:z.string().optional()}),async execute(v){return github.createIssue(v.owner,v.repo,v.title,v.body);}})
    ]
  };
}
