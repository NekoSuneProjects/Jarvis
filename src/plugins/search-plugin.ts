import { z } from "zod";
import type { SearxResult } from "../integrations/searxng.js";
import type { SearchBackend, SearchOptions } from "../integrations/web-search.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const common=z.object({
  query:z.string().min(1),
  language:z.string().optional(),
  safesearch:z.union([z.literal(0),z.literal(1),z.literal(2)]).optional(),
  limit:z.number().int().min(1).max(50).default(10),
  timeRange:z.enum(["day","month","year"]).optional()
});

export interface CitedResult extends SearxResult {
  /** The number to cite it by, as [1]. */
  n:number;
  source:string;
}

const host=(url:string)=>{
  try{
    return new URL(url).hostname.replace(/^www\./,"");
  }catch{
    return url;
  }
};

/** Numbers results so answers can cite them as [1], [2], and lists the sources. */
export function cite(query:string,results:SearxResult[]){
  const cited:CitedResult[]=results.map((result,index)=>({n:index+1,source:host(result.url),...result}));
  return {
    query,
    results:cited,
    sources:cited.map((result)=>`[${result.n}] ${result.title} - ${result.url}`),
    citeAs:"Cite the results you use by number, as [1], and list those sources at the end."
  };
}

/** Writes a short answer from search results. Given by the server when an AI is set up. */
export type Summarise=(prompt:string)=>Promise<string>;

export function summaryPrompt(query:string,results:CitedResult[]):string{
  const listed=results.map((result)=>
    `[${result.n}] ${result.title} (${result.source})${result.publishedDate?`, ${result.publishedDate}`:""}\n${(result.content ?? "").slice(0,600)}`
  ).join("\n\n");
  return [
    `Answer the question "${query}" in a short paragraph or a few bullet points, using only these search results.`,
    "Cite every claim with the result's number in square brackets, such as [2]. Say so if the results do not answer it.",
    "",
    listed
  ].join("\n");
}

export function createSearchPlugin(search:SearchBackend,summarise?:Summarise):JarvisPlugin{

  const options=(value:z.output<typeof common>,category?:string):SearchOptions=>({
    categories:category,
    language:value.language,
    safesearch:value.safesearch,
    limit:value.limit,
    timeRange:value.timeRange
  });

  const run=(category?:string)=>async (value:z.output<typeof common>)=>
    cite(value.query,await search.search(value.query,options(value,category)));

  return {
    id:"search",
    name:"Web Search",
    version:"0.3.0",
    description:"Real-time web, news, image and video search through SearXNG, OmniRoute or DuckDuckGo, with numbered sources to cite.",
    configured:(tool)=>search.configured && (tool.name!=="web.search.summarise" || Boolean(summarise)),
    tools:[
      defineTool({
        name:"web.search",
        description:"Search the general web. Results are numbered; cite them as [1].",
        capability:"web.search",
        input:common,
        execute:run()
      }),
      defineTool({
        name:"web.search.news",
        description:"Search recent news sources.",
        capability:"web.search",
        input:common,
        execute:run("news")
      }),
      defineTool({
        name:"web.search.images",
        description:"Search images and return image/thumbnail metadata when available.",
        capability:"web.search",
        input:common,
        execute:run("images")
      }),
      defineTool({
        name:"web.search.videos",
        description:"Search video sources.",
        capability:"web.search",
        input:common,
        execute:run("videos")
      }),
      defineTool({
        name:"web.search.site",
        description:"Search within a specific site/domain.",
        capability:"web.search",
        input:common.extend({site:z.string().min(1)}),
        async execute(value){
          const query=`site:${value.site} ${value.query}`;
          return cite(query,await search.search(query,options(value)));
        }
      }),
      defineTool({
        name:"web.search.summarise",
        description:"Search the web and get a short summary answer with numbered source citations.",
        capability:"web.search",
        input:common.extend({
          limit:z.number().int().min(1).max(15).default(8),
          news:z.boolean().default(false).describe("Search news instead of the general web")
        }),
        async execute(value){
          if(!summarise) throw new Error("Summaries need an AI provider");
          const found=cite(value.query,await search.search(value.query,options(value,value.news?"news":undefined)));
          if(!found.results.length) return {...found,summary:"No results found."};
          const summary=(await summarise(summaryPrompt(value.query,found.results))).trim();
          return {query:value.query,summary,sources:found.sources};
        }
      })
    ]
  };
}
