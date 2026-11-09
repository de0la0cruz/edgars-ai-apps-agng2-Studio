// Pure producers. Calling these functions does not register or admit a result.
import {loadRegexLibrarySuiteRegistry} from '../../packages/regex-ontology/src/library.ts';
import {loadOntologyDatabase} from '../../packages/regex-ontology/src/loader.ts';
import {RegexOntology} from '../../packages/regex-ontology/src/ontology.ts';
import {terminologyLexicalTerms} from '../../packages/regex-ontology/src/terminology.ts';
import {buildRegularExchangeProjection} from '../agng-sector12-regex-astsp-sse-v1.0.0/src/registry.mjs';
import {parseMarkdownStructuralAst,flattenAst} from '../agng-sector12-regex-astsp-sse-v1.0.0/src/markdown-ast.mjs';
import {cosineSimilarity} from '../agng-sector12-regex-astsp-sse-v1.0.0/src/embedding.mjs';
import {sha,canonical,need,bytes,REPO} from './common.mjs';
import path from 'node:path';
const byteAt=(text,n)=>Buffer.byteLength(text.slice(0,n),'utf8');
const intersect=(s,a,b)=>s.document.passages.filter(p=>p.span.start_byte<b&&p.span.end_byte>a).map(p=>p.span.span_id);
const within=(s,a,b)=>s.document.passages.some(p=>p.span.start_byte<=a&&p.span.end_byte>=b);
export function liveRegistry(){
 const b=loadOntologyDatabase(path.join(REPO,'knowledge/regex/Phenomenological_Differential_Topologics_Regex_Database.json'));
 const library=loadRegexLibrarySuiteRegistry(b.path),ontology=new RegexOntology(b);
 need(library.registry.registry_version==='2.0.0','LIVE_REGISTRY_VERSION');
 need(ontology.sourceFolderChecksums.includes(library.registry.live_foundation.overlay_sha256),'LIVE_OVERLAY_UNLOADED');
 return {library,ontology,base:b,identity:{registry_id:library.registry.registry_id,version:library.registry.registry_version,loaded_sha256:library.checksum,runtime_sha256:ontology.runtimeChecksum,component_sha256:[...ontology.componentChecksums]}};
}
function result(s,lens,evidence_class,items,extra={}){return {run_id:s.document.run_id,lens,terminal:'RESULT_'+lens,source_sha256:s.document.source.sha256,source_snapshot_sha256:s.document.witness.source_snapshot_sha256,evidence_class,rank_policy:'LENS_LOCAL_ONLY_NO_CROSS_LENS_SCORE',items:items.map((x,i)=>({...x,rank:i+1})),...extra};}
export function registry(s,r=liveRegistry()){
 const items=r.ontology.match(s.text,{documentId:s.document.witness.witness_id,revisionId:s.document.witness.revision_id,scope:'recommended_high_specificity_alternation'}).map(m=>{const a=byteAt(s.text,m.characterStart),b=byteAt(s.text,m.characterEnd);return {start_byte:a,end_byte:b,span_ids:intersect(s,a,b),term:m.canonicalTerm,category:m.category,origin:m.origin,anchored:m.anchored,ambiguous:m.ambiguous,context_start_byte:byteAt(s.text,m.contextCharacterStart),context_end_byte:byteAt(s.text,m.contextCharacterEnd),relation_status:'RELATION_UNKNOWN'};}).filter(m=>within(s,m.start_byte,m.end_byte));
 return result(s,'REGISTRY','LEXICAL_OCCURRENCE_ONLY',items,{registry:r.identity});
}
export function exchangeProjection(r=liveRegistry()){
 // Exact one-to-one base projection plus separately keyed controlled overlays.
 const base=buildRegularExchangeProjection(bytes(r.base.path),{expectedSha256:r.base.checksum});
 const entries=base.entries.map(e=>({id:e.exchangeId,surface:e.surface,canonical:e.surface,origin:'IMMUTABLE_BASE_LAYER',sourceLocators:e.sourceLocators}));
 const add=(surface,canonicalTerm,origin,locator)=>entries.push({id:sha(canonical([origin,locator,surface,canonicalTerm])),surface,canonical:canonicalTerm,origin,sourceLocators:[locator]});
 for(const o of [...r.ontology.overlays,...r.ontology.sourceFolderOverlays])for(const [i,t] of o.terms.entries())for(const f of t.surface_forms)add(f.value,t.canonical_term,o.overlay_id,'/terms/'+i);
 for(const t of terminologyLexicalTerms(r.ontology.terminologyComponents))for(const surface of t.surfaces)add(surface,t.canonicalTerm,t.component.id,t.stableId);
 const distinct=new Map();for(const e of entries){if(distinct.has(e.id))need(canonical(distinct.get(e.id))===canonical(e),'EXCHANGE_ID_COLLISION');else distinct.set(e.id,e);}
 const unique=[...distinct.values()].sort((a,b)=>a.id.localeCompare(b.id));
 return {registry:r.identity,entries:unique,duplicate_identical_projection_rows:entries.length-unique.length,projection_sha256:sha(canonical(unique)),scope:'BASE_PLUS_ALL_LOADED_CONTROLLED_OVERLAYS',semantic_relation_claimed:false};
}
export function exchange(s,p=exchangeProjection()){
 // Literal surface correspondence, not a semantic query. No Registry rank reuse.
 const items=[];for(const e of p.entries){need(e.surface.length<=4096,'TERM_BOUND');const escaped=e.surface.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const re=new RegExp('(?<![\\p{L}\\p{N}_])'+escaped+'(?![\\p{L}\\p{N}_])','giu');
   for(const m of s.text.matchAll(re)){const a=byteAt(s.text,m.index),b=byteAt(s.text,m.index+m[0].length);if(within(s,a,b))items.push({exchange_id:e.id,start_byte:a,end_byte:b,span_ids:intersect(s,a,b),registry_locators:e.sourceLocators,origin:e.origin,relation_status:'RELATION_UNKNOWN'});need(items.length<=100000,'EXCHANGE_RESULT_BOUND');}}
 items.sort((a,b)=>a.start_byte-b.start_byte||a.exchange_id.localeCompare(b.exchange_id));
 return result(s,'EXCHANGE','LEXICAL_CORRESPONDENCE_ONLY',items,{registry:p.registry,projection_sha256:p.projection_sha256});
}
export function astsp(s){const ast=parseMarkdownStructuralAst(s.text,{sourceRevisionId:s.document.witness.revision_id,maxBytes:2*1024*1024});
 const items=flattenAst(ast.root).filter(n=>n.type!=='root').map(n=>{const a=byteAt(s.text,n.sourceRange.startOffset),b=byteAt(s.text,n.sourceRange.endOffset);return {node_id:n.nodeId,type:n.type,start_byte:a,end_byte:b,span_ids:intersect(s,a,b),start_line:n.sourceRange.startLine,end_line:n.sourceRange.endLine,heading_path:n.headingPath,explicit_bracket_relation:n.explicitRelation??null,relation_status:'ARGUMENT_RELATION_CANDIDATE'};}).filter(n=>n.span_ids.length);
 return result(s,'ASTSP','DOCUMENT_STRUCTURE_ONLY',items,{parser:ast.parser,diagnostics:ast.diagnostics,source_explicit_argument_relation:false});
}
export function sse(s,vectors,profile,evaluation){
 need(profile.provider==='OLLAMA_LOOPBACK'&&profile.status==='ACTIVE'&&profile.productionEligible===true&&profile.normalization==='L2'&&profile.truncate===false,'SSE_PROFILE_NOT_QUALIFIED');
 need(/^[a-f0-9]{64}$/.test(profile.modelDigest)&&Number.isSafeInteger(profile.dimensions)&&profile.dimensions>=32&&profile.dimensions<=8192,'SSE_PROFILE_IDENTITY');
 need(evaluation.decision==='PASS'&&evaluation.profile_sha256===sha(canonical(profile))&&/^[a-f0-9]{64}$/.test(evaluation.evaluation_set_sha256),'SSE_EVALUATION_UNBOUND');
 need(vectors.run_id===s.document.run_id&&vectors.source_sha256===s.document.source.sha256&&vectors.source_snapshot_sha256===s.document.witness.source_snapshot_sha256,'SSE_CROSS_RUN_OR_REVISION');
 need(vectors.profile_sha256===sha(canonical(profile))&&vectors.modelDigest===profile.modelDigest&&vectors.proof_class==='ACTUAL_LOCAL_EMBEDDINGS'&&!vectors.fixture,'SSE_VECTOR_PROVENANCE');
 const ids=s.document.passages.map(p=>p.span.span_id);need(vectors.rows.length===ids.length&&new Set(vectors.rows.map(r=>r.span_id)).size===ids.length,'SSE_COVERAGE');
 function vector(a){need(Array.isArray(a)&&a.length===profile.dimensions&&a.every(Number.isFinite),'SSE_VECTOR_INVALID');need(Math.abs(a.reduce((n,x)=>n+x*x,0)-1)<0.0001,'SSE_VECTOR_NOT_L2');return a;}
 const query=vector(vectors.query_vector);need(typeof vectors.query==='string'&&vectors.query.trim()&&vectors.query_sha256===sha(vectors.query),'SSE_QUERY_UNBOUND');
 const items=vectors.rows.map(r=>{need(ids.includes(r.span_id),'SSE_UNSELECTED_SPAN');return {span_ids:[r.span_id],score:cosineSimilarity(query,vector(r.vector)),relation_status:'ARGUMENT_RELATION_CANDIDATE'};}).sort((a,b)=>b.score-a.score||a.span_ids[0].localeCompare(b.span_ids[0]));
 return result(s,'SSE','EMBEDDING_SIMILARITY_ONLY',items,{profile_sha256:sha(canonical(profile)),modelDigest:profile.modelDigest,evaluation_set_sha256:evaluation.evaluation_set_sha256,query_sha256:vectors.query_sha256});
}
