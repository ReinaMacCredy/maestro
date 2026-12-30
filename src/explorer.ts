import type { Review } from "./project.ts";
import type { Fact } from "./records.ts";
import { randomBytes } from "node:crypto";

const esc = Bun.escapeHTML;
const detail = (title: string, body: string, section: string, domain = "", platform = "all", action = "") =>
  `<details data-section="${esc(section)}" data-domain="${esc(domain)}" data-platform="${esc(platform)}"><summary>${esc(title)}</summary><pre>${esc(body)}</pre>${action}</details>`;
function card(f: Fact, section: string, index: number, shareable = false) {
  const { domain, id, title, kind, platform, status, body, ...fields } = f;
  const extra = Object.entries(fields)
    .map(([k, v]) => k + "   " + (Array.isArray(v) ? v.join(", ") : String(v)))
    .join("\n");
  const tools = `<footer><button data-edit="${index}">Edit a draft</button>${status === "accepted" && !f.reviewedBase && shareable ? `<button data-share="${index}">Preview handoff</button>` : ""}</footer>`;
  return detail(
    `${domain} / ${id}   ·   ${kind}   ·   ${status}   ·   ${platform ?? "all"}\n${title}`,
    body + "\n\n" + extra,
    section,
    domain,
    platform,
    tools,
  );
}

export function explorer(v: Review, verify: boolean) {
  const nonce = randomBytes(16).toString("hex");
  const { lean, fast, robust, learn } = v.verification;
  const facts = [...v.knowledge, ...robust, ...learn];
  const options = (values: string[]) => values.map((x) => `<option>${esc(x)}</option>`).join("");
  const sections = [
    [
      "Knowledge",
      v.knowledge.map((f, i) => card(f, "Knowledge", i, !v.working && !v.limits.some((l) => l.startsWith("Unreadable")))).join("") +
        v.constraints.map((c) => detail("Local " + c.kind + " · tracker.log:" + c.line, c.text, "Knowledge")).join(""),
      "No project records in this scope. Open Sources to inspect code, tests and documents.",
    ],
    [
      "Verification",
      (v.assessment
        ? detail(
            (v.requirement ?? "") + " · " + v.assessment.reason,
            JSON.stringify({ policy: v.policy, ...v.assessment }, null, 2),
            "Verification",
          )
        : "") +
        "<h3>Lean</h3>" +
        lean
          .map((l) =>
            detail(
              l.domain + " / " + l.id + " · " + (l.tests.join(", ") || "No linked test"),
              "Recorded counterexamples: " + (l.counterexamples.join(", ") || "none"),
              "Verification",
              l.domain,
            ),
          )
          .join("") +
        "<h3>Fast</h3>" +
        (fast
          .map((f) =>
            detail(
              f.id + " · " + f.baseline + " → " + f.candidate,
              "First failure Δ " +
                (f.firstFailureMs === null ? "unknown" : f.firstFailureMs + " ms") +
                "\nTotal Δ " +
                f.elapsedMs +
                " ms",
              "Verification",
              f.domain,
            ),
          )
          .join("") || "<p>No comparable pair recorded.</p>") +
        "<h3>Robust</h3>" +
        robust.map((f, i) => card(f, "Verification", i + v.knowledge.length)).join("") +
        "<h3>Learn</h3>" +
        learn.map((f, i) => card(f, "Verification", i + v.knowledge.length + robust.length)).join("") +
        v.checks
          .map((c) =>
            detail("Local item #" + c.item + " · " + c.state + " · exit " + c.exit, JSON.stringify(c, null, 2), "Verification"),
          )
          .join(""),
      "No linked observations yet.",
    ],
    [
      "History",
      v.history.map((h) => detail(h.time.slice(0, 10) + "   " + h.title, h.commit + "\n" + h.time, "History")).join(""),
      "No committed domain history in this snapshot.",
    ],
    [
      "Sources",
      v.sources.map((s) => detail(s.kind + " · " + s.path + ":" + s.line, s.excerpt, "Sources")).join(""),
      "No matching source excerpts.",
    ],
  ];
  const first = verify ? "Verification" : !facts.length && !v.constraints.length && v.sources.length ? "Sources" : "Knowledge";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<title>${esc(v.target)} · Maestro</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#192c33;background:#f5f7fa;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
header{background:#102e39;color:white;padding:19px 5vw;display:flex;align-items:center;gap:18px}header strong{font:700 24px Georgia}header span{color:#a2ddd0}header small{margin-left:auto}
main{width:min(1160px,92%);margin:34px auto}h1{font:normal clamp(32px,5vw,52px)/1.15 Georgia;margin:8px 0 14px}h2{font-size:20px}h3{margin:25px 0 8px;color:#155747}
p,small{color:#536774}header small{color:#dcf2eb}code{font-size:13px}aside{background:#e4efed;padding:14px 18px;border-left:4px solid #04795f;margin:20px 0;font-size:14px}nav,footer,.controls{display:flex;gap:8px;flex-wrap:wrap}
button,input,select,textarea{font:inherit;max-width:100%;color:inherit;border:1px solid #becdd3;background:white;padding:9px 13px;border-radius:7px}button,summary,select{cursor:pointer}
input{flex:1;min-width:160px}nav{margin:25px 0 20px;border-bottom:1px solid #c3d2d9}nav button{border:0;background:none;border-radius:0;border-bottom:3px solid transparent;font-weight:600}nav button[aria-pressed=true]{border-color:#08715c;color:#06654e}
button:hover,summary:hover{background:#e3f1ed}details{border-radius:9px;border:1px solid #d3dee3;background:white;margin:9px 0;overflow:hidden}summary{padding:15px 18px;font-weight:550;white-space:pre-wrap}details[open] summary{border-bottom:1px solid #d3dee3;background:#eef5f3}
pre{font:15px/1.6 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;padding:0 18px}footer{padding:12px 18px}dialog{width:min(700px,95%);border:0;border-radius:14px;padding:24px;color:inherit}dialog::backdrop{background:#09283699}textarea{width:100%;min-height:180px}dialog pre{background:#f2f6f8;padding:16px}dialog button{margin:6px 6px 0 0}
@media(max-width:560px){header{gap:10px}header small{display:none}nav{gap:0}nav button{font-size:14px;padding:9px 6px}main{margin:18px auto}input{flex-basis:100%}pre{font-size:13px}}
</style></head><body>
<header><strong>Maestro</strong><span>Project explorer</span><small>Offline snapshot</small></header>
<main><small>${esc(v.working ? "Working tree · base" : "Revision")} · ${esc(v.platform)}</small><h1>${esc(v.target)}</h1>
<code>${esc(v.commit)}</code>
<aside>${v.limits.map(esc).join("<br>")}</aside>
<div class="controls"><input type="search" placeholder="Find a decision, test or source" aria-label="Search">
<select aria-label="Domain"><option value="">All domains</option>${options(v.domains)}</select>
<select aria-label="Platform"><option value="">${esc(v.platform === "all" ? "All platforms" : v.platform)}</option>${v.platform === "all" ? options(v.platforms.filter((x) => x !== "all")) : ""}</select>
</div><p id="filter">Filters narrow the display only. Re-run with --platform to assess scope.</p>
<nav>${sections.map(([key]) => `<button aria-pressed="${key === first}">${key}</button>`).join("")}</nav>
${sections.map(([key, content, empty]) => `<section ${key === first ? "" : "hidden"}><h2>${key}</h2>${content}<p class="empty">${empty}</p></section>`).join("")}
<p>Drafts stay in this page. Review diff before exporting. Preview handoff is available for accepted records only.</p>
<dialog><h2></h2><p></p><textarea aria-label="Draft"></textarea><pre></pre><button id="diff">Review diff</button><button id="download">Save draft</button><button id="close">Close</button></dialog>
</main>
<script nonce="${nonce}">
const records=${JSON.stringify(facts.map((f) => ({ id: f.id, body: f.body, mode: f.mode, platform: v.platform === "all" ? f.platform : v.platform, version: f.version }))).replaceAll("<", "\\u003c")};
const commit=${JSON.stringify(v.commit)};
const all=s=>[...document.querySelectorAll(s)],one=s=>document.querySelector(s);
const tabs=all("nav button"),sections=all("section"),[domain,platform]=all("select"),search=one("input");
function filter(){
 let visible=0;
 for(const section of sections){
  let count=0;
  for(const row of section.querySelectorAll("details")){
   const d=row.dataset;
   row.hidden=!!((domain.value&&d.domain&&domain.value!==d.domain)||(platform.value&&d.platform!=="all"&&platform.value!==d.platform)||!row.textContent.toLowerCase().includes(search.value.toLowerCase()));
   if(!row.hidden)count++;
  }
  section.querySelector(".empty").hidden=!!count;
  if(!section.hidden)visible=count;
 }
 one("#filter").textContent=visible+" matches in this view. Filters only change display. Re-run with --platform to assess scope.";
}
tabs.forEach((button,i)=>button.onclick=()=>{tabs.forEach((tab,j)=>{tab.setAttribute("aria-pressed",String(i===j));sections[j].hidden=i!==j});filter()});
for(const el of [domain,platform,search])el.oninput=filter;
filter();
const drafts=new Map(),dialog=one("dialog"),editor=one("textarea"),output=one("dialog pre"),save=one("#download"),diff=one("#diff");
one("#close").onclick=()=>dialog.close();
for(const button of all("[data-edit],[data-share]"))button.onclick=()=>{
 const sharing=button.hasAttribute("data-share"),i=button.dataset.edit??button.dataset.share,r=records[i];
 one("dialog h2").textContent=sharing?"Preview handoff":"Propose a change · "+r.id;
 one("dialog p").textContent=sharing?"Only this excerpt is included. Review it before sharing. Nothing is sent.":"Base "+r.version+" · proposal only";
 editor.hidden=diff.hidden=sharing;save.hidden=true;
 editor.value=sharing?"":drafts.get(i)??r.body;
 output.textContent=sharing?JSON.stringify({commit,platform:r.platform??"all",mode:r.mode??"context",excerpt:r.body,limitations:["Only this excerpt was selected. Other permissions, obligations, implementation and verification remain undetermined."]},null,2):"";
 editor.oninput=()=>{drafts.set(i,editor.value);output.textContent="";save.hidden=true};
 diff.onclick=()=>{output.textContent="- "+r.body.split("\\n").join("\\n- ")+"\\n+ "+editor.value.split("\\n").join("\\n+ ");save.hidden=editor.value===r.body};
 save.onclick=()=>{const a=document.createElement("a");a.download=r.id+"-proposal.md";a.href=URL.createObjectURL(new Blob(["# Proposal · "+r.id+"\\n\\nBase "+commit+" / "+r.version+"\\n\\n"+editor.value],{type:"text/markdown"}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)};
 dialog.showModal();
};
</script></body></html>`;
}
