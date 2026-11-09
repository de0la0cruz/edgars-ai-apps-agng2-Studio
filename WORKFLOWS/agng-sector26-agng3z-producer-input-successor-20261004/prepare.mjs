// Explicit offline preparation only. No producer run, network, model, or admission.
import fs from 'node:fs';
import path from 'node:path';
import {ROOT,REPO,RUN,sha,canonical,load,reference,selection,create,need,FLAGS} from './common.mjs';
const out=path.join(REPO,'.agng/state/c0/s26/agng3z-producer-input-successor-20261004');
const prior=path.join(REPO,'.agng/state/c0/s26/agng3z-execution-successor-20261003');
const before=reference(path.join(out,'BEFORE.json')),inventory=load(before),archive=inventory.roots.find(r=>r.root==='CERG-R(ASe)LDLOMLAN SOURCE');
need(sha(JSON.stringify(archive.entries))===archive.aggregate_sha256,'INVENTORY_RECIPE_REPRODUCTION');
const selected=reference(path.join(prior,'SELECTION.AGNG3z.NATIVE_CANDIDATE.v1.json')),s=selection(selected);
const owner=reference(path.join(REPO,'.agng/state/c0/s13',RUN,'OWNER_REQUEST.AGNG3z.v1.json')),o=load(owner);
need(o.voidTerminology.operativeWord==='protected voids','VOID_OWNER_DEFINITION_UNRESOLVED');
const formats={};for(const e of archive.entries){const ext=path.extname(e.path).toLowerCase()||'NO_SUFFIX';formats[ext]=(formats[ext]||0)+1;}
const coverage=create(out,'SOURCE_SCOPE_ASSESSMENT.v1.json',{schema:'agng3z.source-scope-assessment.v1',run_id:RUN,owner,inventory:before,archive_aggregate_sha256:archive.aggregate_sha256,aggregateRecipe:inventory.recipe,format_counts:formats,
  selection:selected,selected_witness_scope:'ALL_NATIVE_PARAGRAPHS_OF_ADDITIONAL_OWNER_NAMED_GENERATIONS_WITNESS',archive_file_count:archive.entries.length,
  whole_archive_semantic_coverage:false,semantic_sufficiency:'NOT_YET_ESTABLISHED',exclusions_as_irrelevant:[],
  rationale:'A standalone Generations witness cannot establish the Owner requested entire semantically relevant shared archive. File names, Registry hits and structural enumeration cannot adjudicate philosophical relevance. Preserve every archive revision for independent semantic assessment and separately admitted retrieval; do not disclose the whole archive implicitly.',
  files:archive.entries.map(e=>({...e,format:path.extname(e.path).toLowerCase(),status:e.kind!=='FILE'?'PENDING_UNSUPPORTED_NONREGULAR':!['.txt','.md','.markdown'].includes(path.extname(e.path).toLowerCase())?'PENDING_FORMAT_NATIVE_PARSER_AND_SEMANTIC_REVIEW':'PENDING_SEMANTIC_RELEVANCE_ASSESSMENT',reason:'INVENTORIED_NOT_EXCLUDED_NO_SEMANTIC_JUDGMENT_FROM_METADATA'})),...FLAGS});
const histRef=reference(path.join(ROOT,'HISTORICAL_REFERENCES.v2.json')),hist=load(histRef);
const disclosure=create(out,'DISCLOSURE_MANIFEST.v1.json',{schema:'agng3z.disclosure-manifest.v1',run_id:RUN,status:'FROZEN_CANDIDATE_NOT_DISCLOSURE_ADMISSION',provider:'claude',model:'claude-opus-4-6',endpoint:'https://api.anthropic.com/v1/messages',sourceDisclosure:'EXACT_SELECTED_EXCERPTS_ONLY',owner,selection:selected,source:s.document.source,source_snapshot_sha256:s.document.witness.source_snapshot_sha256,
  item_count:s.document.passages.length,selected_bytes:s.document.coverage.selected_bytes,total_source_bytes:s.raw.length,spans:s.document.passages.map(p=>({span_id:p.span.span_id,start_byte:p.span.start_byte,end_byte:p.span.end_byte,offset_unit:'UTF8_BYTE',locus:p.locus,raw_sha256:p.raw_sha256})),
  historical_references:histRef,historical_items:hist.references.map(r=>({id:r.id,note_sha256:sha(r.note),eligible:r.eligibleForDisclosure,retrieval:r.retrieval})),
  unresolved:['SHARED_ARCHIVE_SEMANTIC_SELECTION_NOT_SUFFICIENT','FINAL_LENS_RESULT_PAYLOAD_NOT_YET_BOUND','APPLICABLE_ACCOUNT_AND_EXACT_DISCLOSURE_ADMISSION_OWED'],payload_frozen:false,sourceWrites:0,providerCalls:0,...FLAGS});
const bundle=create(out,'INPUT_BUNDLE.v1.json',{schema:'agng3z.precursor-input.v1',run_id:RUN,selection:selected,source_scope_assessment:coverage,inventory:before,historical_references:histRef,disclosure_manifest:disclosure,owner_request:owner,void_definition:o.voidTerminology,result_contract:reference(path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-execution-successor-20261003/RESULT_CONTRACT.v2.json')),
  precursor_output_root:path.join(REPO,'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic',RUN,'precursors-20261004'),
  actual_five_results:[],final_generation_ready:false,sourceWrites:0,providerCalls:0,...FLAGS});
console.log(JSON.stringify({input_bundle:bundle,disclosure_manifest:disclosure,coverage,archive_count:archive.entries.length,formats,actualFiveResults:0,providerCalls:0}));
