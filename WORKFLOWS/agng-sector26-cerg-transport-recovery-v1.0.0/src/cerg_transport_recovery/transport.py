"""Deterministic recognition of the separately qualified native limit-recovery trajectory.

Recognition is verdict-neutral. Quality admission remains the unchanged Review
schema plus exact candidate IDs and PASS predicates. The old parser is untouched.
"""
import json, math
from cerg_studio.common import Hold, canonical, digest, strict_json
from cerg_studio.candidate import Review, claim_records, limitation_records, parse_review
from cerg_studio import claude_review as old

def require(value, code):
    if not value: raise Hold(code)

def contains_review(text):
    """Refuse a competing typed verdict, including a typed fragment in prose."""
    decoder=json.JSONDecoder()
    for index,char in enumerate(text):
        if char!='{': continue
        try: value,_=decoder.raw_decode(text[index:])
        except ValueError: continue
        if isinstance(value,dict) and value.get('decision') in ('PASS','REVISE'):
            return True
    return False

def parse_recorded_response(raw, profile, candidate, notice_sha256, first_plain_sha256):
    require(isinstance(raw,bytes) and 0<len(raw)<=old.OUTPUT_LIMIT and raw.endswith(b'\n'),'TRANSPORT_JSONL_BOUNDARY')
    events=[strict_json(line) for line in raw.splitlines() if line.strip()]
    require(events and all(isinstance(e,dict) for e in events),'TRANSPORT_EVENT_ENVELOPE')
    require(all(e.get('type') in {'system','assistant','user','rate_limit_event','result'} and
        (e.get('type')!='system' or e.get('subtype') in {'init','thinking_tokens'}) for e in events),'TRANSPORT_UNEXPECTED_EVENT')
    initial=[e for e in events if e.get('type')=='system' and e.get('subtype')=='init']
    results=[e for e in events if e.get('type')=='result']
    require(len(initial)==1 and events[0] is initial[0] and len(results)==1 and events[-1] is results[0],'TRANSPORT_EVENT_ORDER')
    init,result=initial[0],results[0]
    require(init.get('model')==old.MODEL_ID and init.get('claude_code_version')==old.CLI_VERSION and
        init.get('tools')==['StructuredOutput'] and init.get('mcp_servers')==[] and init.get('skills')==[] and
        init.get('slash_commands')==[] and init.get('additional_directories')==[] and init.get('apiKeySource')=='none' and
        init.get('permissionMode')=='dontAsk' and len(init.get('plugins',[]))==len(old.BUILTIN_PLUGINS) and
        {p.get('name') for p in init.get('plugins',[])}==old.BUILTIN_PLUGINS and
        all(p.get('path')=='builtin' for p in init['plugins']),'TRANSPORT_ISOLATION_OR_MODEL')
    session=init.get('session_id')
    require(isinstance(session,str) and session and all(e.get('session_id',session)==session and
        e.get('parent_tool_use_id') is None for e in events),'TRANSPORT_SESSION_OR_PARENT')
    assistants=[(i,e['message']) for i,e in enumerate(events) if e.get('type')=='assistant']
    ids=list(dict.fromkeys(m.get('id') for _,m in assistants))
    require(len(ids)==2 and all(isinstance(i,str) and i for i in ids) and
        all(m.get('model')==old.MODEL_ID and m.get('role')=='assistant' and isinstance(m.get('content'),list) for _,m in assistants),'TRANSPORT_MODEL_MESSAGES')
    first=[(i,m) for i,m in assistants if m['id']==ids[0]];second=[(i,m) for i,m in assistants if m['id']==ids[1]]
    first_blocks=[b for _,m in first for b in m['content']]
    second_blocks=[b for _,m in second for b in m['content']]
    require(first_blocks and all(isinstance(b,dict) and b.get('type') in ('thinking','text') for b in first_blocks),'TRANSPORT_FIRST_MESSAGE_TOOL_OR_TYPE')
    plain=''.join(b['text'] for b in first_blocks if b['type']=='text')
    require(plain and not contains_review(plain),'TRANSPORT_EARLIER_TYPED_REVIEW')
    require(digest(plain.encode())==first_plain_sha256,'TRANSPORT_FIRST_PLAIN_BINDING')
    require(len(second)==1 and len(second_blocks)==1 and second_blocks[0].get('type')=='tool_use' and
        second_blocks[0].get('name')=='StructuredOutput' and second_blocks[0].get('caller')=={'type':'direct'},'TRANSPORT_FINAL_TOOL')
    use=second_blocks[0];require(isinstance(use.get('id'),str) and use['id'],'TRANSPORT_TOOL_ID')
    users=[(i,e) for i,e in enumerate(events) if e.get('type')=='user']
    require(len(users)==2,'TRANSPORT_USER_EVENT_COUNT')
    (notice_i,notice),(tool_i,tool_event)=users
    require(first[-1][0]<notice_i<second[0][0]<tool_i<len(events)-1 and
        all(i<notice_i for i,_ in first),'TRANSPORT_TRAJECTORY_ORDER')
    nc=notice.get('message',{}).get('content');tc=tool_event.get('message',{}).get('content')
    require(notice.get('isSynthetic') is True and notice.get('message',{}).get('role')=='user' and
        isinstance(nc,list) and len(nc)==1 and nc[0].get('type')=='text' and isinstance(nc[0].get('text'),str) and
        digest(nc[0]['text'].encode())==notice_sha256,'TRANSPORT_NATIVE_LIMIT_NOTICE')
    require(tool_event.get('message',{}).get('role')=='user' and isinstance(tc,list) and len(tc)==1 and
        tc[0].get('type')=='tool_result' and tc[0].get('tool_use_id')==use['id'] and
        tc[0].get('is_error',False) is False,'TRANSPORT_FORMATTER_RESULT')
    require(result.get('subtype')=='success' and result.get('is_error') is False and
        result.get('terminal_reason')=='completed' and result.get('stop_reason')=='tool_use' and
        result.get('num_turns')==3 and result.get('permission_denials')==[] and
        result.get('subagent_stats',{}).get('spawned')==0 and result.get('safety_stops')==0 and
        result.get('api_error_status') is None and result.get('queued_turn_count')==0 and result.get('result_index')==0,'TRANSPORT_INCOMPLETE_EXECUTION')
    mu=result.get('modelUsage',{});usage=result.get('usage',{});output=usage.get('output_tokens')
    require(set(mu)=={old.MODEL_ID} and mu[old.MODEL_ID].get('provider')=='firstParty' and
        mu[old.MODEL_ID].get('canonicalModel')==old.MODEL_ID,'TRANSPORT_PROVIDER_IDENTITY')
    require(type(output) is int and 0<output<=old.MAX_OUTPUT_TOKENS*2 and output<=old.MAX_TOTAL_OUTPUT_TOKENS and
        type(mu[old.MODEL_ID].get('outputTokens')) is int and mu[old.MODEL_ID]['outputTokens']==output,'TRANSPORT_COMPLETION_LIMIT')
    require(isinstance(usage.get('server_tool_use'),dict) and all(type(v) is int and v==0 for v in usage['server_tool_use'].values()),'TRANSPORT_SERVER_TOOL_USE')
    cost=result.get('total_cost_usd')
    require(type(cost) in (int,float) and math.isfinite(cost) and 0<=cost<=profile['budget_usd_list'],'TRANSPORT_COST_LIMIT')
    value=result.get('structured_output')
    require(value==use.get('input') and strict_json(result.get('result',''))==value,'TRANSPORT_FINAL_OUTPUT_MISMATCH')
    parsed=Review.model_validate(value).model_dump()
    parsed=parse_review(canonical(parsed).decode(),[r['claim_id'] for r in claim_records(candidate)],
        [r['limitation_id'] for r in limitation_records(candidate)])
    return parsed,{'model_messages':2,'native_output_limit_recovery':True,'formatter_schema_errors':0,
        'output_tokens':output,'total_cost_usd_list':cost,'reported_cli_turns':3,
        'first_partial_output_admitted':False,'semantic_review_repeated':False,'new_model_calls':0}
