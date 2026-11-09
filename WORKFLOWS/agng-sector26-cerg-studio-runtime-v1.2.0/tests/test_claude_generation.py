"""Cloud generation boundaries: synthetic traces only; no account or model calls."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from jsonschema.exceptions import ValidationError

from cerg_studio import claude_generation as cloud, claude_review, generation, runtime
from cerg_studio.candidate import GeneratedCandidate
from cerg_studio.common import Hold, canonical, digest, read_json, strict_json, verify_ref, write_once
from test_claude_review import trace_messages, encode_trace
from test_runtime import example_generated, example_selection


def schema_value():
    schema = runtime.generation_schema(example_selection())
    # Two genuine host-shaped choices allow tests to distinguish valid-list changes from invalid enum correction.
    schema['$defs']['GeneratedClaim']['properties']['evidence_ids']['items']['enum'] = ['D1Q001', 'D1Q002']
    return schema


def candidate_trace():
    messages = trace_messages()
    messages[1]['message']['content'][-1]['input'] = copy.deepcopy(example_generated())
    messages[-1]['structured_output'] = copy.deepcopy(example_generated())
    return messages


def repaired_trace():
    messages = candidate_trace()
    second = copy.deepcopy(messages[1]); second['message']['id'] = 'synthetic-repair'
    second['message']['content'][-1]['id'] = 'synthetic-repair-format'
    linked = copy.deepcopy(messages[2]); linked['message']['content'][0]['tool_use_id'] = 'synthetic-repair-format'
    messages[1]['message']['content'][-1]['input']['limitations'] = 'Malformed string, not an array'
    messages[2]['message']['content'][0].update(is_error=True,
        content='Output does not match required schema: /limitations: must be array')
    messages[-1]['num_turns'] = 3
    messages[-1]['usage']['output_tokens'] = 600
    messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens'] = 600
    return [*messages[:3], second, linked, messages[-1]]


class ClaudeGenerationProfileTests(unittest.TestCase):
    def test_profile_is_role_separated_and_binds_shared_transport_and_schema(self):
        review = {'provider': cloud.PROVIDER, 'model_id': cloud.MODEL_ID,
            'review_schema_sha256': 'a'*64, 'system_prompt_sha256': 'b'*64,
            'max_output_tokens':8192,'max_total_output_tokens':16384,'test_double':True}
        with patch.object(claude_review, 'profile_identity', return_value=copy.deepcopy(review)):
            value = cloud.profile_identity()
        self.assertEqual(value['role'], 'generation_and_revision')
        self.assertEqual(value['schema'], 'cerg-studio-claude-generation-profile-v1')
        self.assertNotIn('review_schema_sha256', value)
        self.assertEqual(value['system_prompt_sha256'], digest(cloud.SYSTEM.encode()))
        self.assertEqual(value['generation_schema_template_sha256'], digest(canonical(GeneratedCandidate.model_json_schema())))
        self.assertEqual(verify_ref(value['shared_transport'], Path(claude_review.__file__).parent), Path(claude_review.__file__).read_bytes())
        self.assertIs(cloud.generation_profile_identity, cloud.profile_identity)

    def test_only_exact_host_enum_schema_is_accepted_without_mutation(self):
        schema = schema_value(); before = copy.deepcopy(schema)
        identity = cloud._schema_identity(schema)
        self.assertEqual(schema, before)
        self.assertEqual(identity['evidence_ids'], ['D1Q001','D1Q002'])
        self.assertEqual(identity['sha256'], digest(canonical(schema)))
        bad = copy.deepcopy(schema); bad['additionalProperties'] = True
        with self.assertRaisesRegex(Hold, 'GENERATION_SCHEMA_MISMATCH'): cloud._schema_identity(bad)
        with self.assertRaisesRegex(Hold, 'REQUIRES_HOST_EVIDENCE_ENUM'):
            cloud._schema_identity(GeneratedCandidate.model_json_schema())
        for ids in [[], ['D1Q001','D1Q001'], ['D5Q001'], ['D1Q01'], ['D1Q0000001'], [1], 'D1Q001',
                    [f'D1Q{i:06d}' for i in range(4097)]]:
            bad = copy.deepcopy(schema)
            bad['$defs']['GeneratedClaim']['properties']['evidence_ids']['items']['enum'] = ids
            with self.subTest(ids_count=len(ids)), self.assertRaisesRegex(Hold, 'EVIDENCE_ENUM_INVALID'):
                cloud._schema_identity(bad)

    def test_command_is_tool_free_account_profile_with_host_schema_and_no_prompt_argument(self):
        schema = schema_value(); command = cloud._command({'cli':{'path':'/synthetic/claude'}},schema)
        for flag in ['--safe-mode','--strict-mcp-config','--disable-slash-commands','--no-session-persistence','--no-chrome']:
            self.assertIn(flag,command)
        for key,value in [('--tools',''),('--mcp-config','{"mcpServers":{}}'),('--setting-sources',''),
                          ('--model','claude-opus-5-5'),('--effort','high'),('--max-turns','2'),('--permission-mode','dontAsk')]:
            self.assertEqual(command[command.index(key)+1],value)
        self.assertEqual(strict_json(command[command.index('--json-schema')+1]),schema)
        self.assertEqual(command[command.index('--system-prompt')+1],cloud.SYSTEM)


class ClaudeGenerationTraceTests(unittest.TestCase):
    def setUp(self):
        self.profile={'budget_usd_list':2,'test_double':True};self.schema=schema_value()

    def validate(self,messages):
        return cloud._validate_response(encode_trace(messages),self.profile,self.schema)

    def test_final_only_text_preserves_candidate_and_omits_private_reasoning(self):
        text,usage,metadata=self.validate(candidate_trace())
        self.assertEqual(strict_json(text),example_generated())
        self.assertNotIn('Private synthetic reasoning',text)
        self.assertEqual(usage['output_tokens'],250)
        self.assertEqual(metadata['model_messages'],1)
        self.assertFalse(metadata['format_repair_performed'])

    def test_unknown_final_quote_ids_and_extra_source_locators_are_rejected(self):
        for mutate in [lambda c:c['summary'].update(evidence_ids=['D1Q999']),
                       lambda c:c['summary'].update(span_ids=['S'+'b'*24]),
                       lambda c:c.update(write_to_source=True)]:
            messages=candidate_trace();value=messages[1]['message']['content'][-1]['input'];mutate(value)
            messages[-1]['structured_output']=copy.deepcopy(value)
            with self.assertRaises((ValidationError,ValueError)):self.validate(messages)

    def test_one_actual_schema_error_allows_only_structural_repair(self):
        text,_,metadata=self.validate(repaired_trace())
        self.assertEqual(strict_json(text),example_generated())
        self.assertEqual(metadata['model_messages'],2)
        self.assertEqual(metadata['formatter_schema_errors'],1)
        self.assertTrue(metadata['format_repair_performed'])

    def test_unknown_enum_can_be_corrected_only_with_evidenced_schema_error(self):
        messages=repaired_trace();first=messages[1]['message']['content'][-1]['input']
        first['limitations']=example_generated()['limitations']
        first['summary']['evidence_ids']=['D1Q999']
        messages[2]['message']['content'][0]['content']='Output does not match required schema: unknown quote ID'
        text,_,_=self.validate(messages)
        self.assertEqual(strict_json(text)['summary']['evidence_ids'],['D1Q001'])
        messages[2]['message']['content'][0].update(is_error=False,content='Accepted')
        with self.assertRaisesRegex(Hold,'REPAIR_WITHOUT_FORMATTER_SCHEMA_ERROR'):self.validate(messages)

    def test_valid_candidate_cannot_be_semantically_retried(self):
        messages=repaired_trace();messages[1]['message']['content'][-1]['input']=example_generated()
        with self.assertRaisesRegex(Hold,'REPAIR_WITHOUT_SCHEMA_FAILURE'):self.validate(messages)

    def test_structural_repair_cannot_change_valid_claim_text_kind_or_ids(self):
        mutations=[lambda c:c['summary'].update(text='A different valid synthetic claim must not replace the original.'),
                   lambda c:c['claims'][0].update(kind='INFERENCE'),
                   lambda c:c['summary'].update(evidence_ids=['D1Q002']),
                   lambda c:c['claims'][0].update(text='A different original claim in this fixed position is not a format repair.'),
                   lambda c:c['claims'].append(copy.deepcopy(c['claims'][0]))]
        for mutate in mutations:
            messages=repaired_trace();first=messages[1]['message']['content'][-1]['input'];mutate(first)
            with self.assertRaisesRegex(Hold,'REPAIR_CHANGED_VALID_CONTENT'):self.validate(messages)

    def test_evidenced_format_repair_can_label_invalid_analysis_role_as_inference_without_rewriting_it(self):
        for role in ['summary', 'alternative', 'counterpressure']:
            messages = repaired_trace()
            original = messages[1]['message']['content'][-1]['input']
            original['limitations'] = example_generated()['limitations']
            original[role]['kind'] = 'PARAPHRASE'
            messages[2]['message']['content'][0]['content'] = 'Output does not match required schema: analytical kind must be INFERENCE'
            before = copy.deepcopy(original)
            text, _, metadata = self.validate(messages)
            final = strict_json(text)
            expected = copy.deepcopy(before); expected[role]['kind'] = 'INFERENCE'
            self.assertEqual(final, expected)
            self.assertEqual(original, before)
            self.assertTrue(metadata['format_repair_performed'])
            self.assertEqual(metadata['model_messages'], 2)

    def test_analysis_role_cannot_be_accepted_as_paraphrase_or_silently_relabelled_by_host(self):
        for role in ['summary', 'alternative', 'counterpressure']:
            messages = candidate_trace()
            messages[1]['message']['content'][-1]['input'][role]['kind'] = 'PARAPHRASE'
            messages[-1]['structured_output'] = copy.deepcopy(messages[1]['message']['content'][-1]['input'])
            before = encode_trace(messages)
            with self.assertRaises(ValidationError): self.validate(messages)
            self.assertEqual(encode_trace(messages), before)
        for role in ['summary', 'alternative', 'counterpressure']:
            original = example_generated(); final = copy.deepcopy(original); final[role]['kind'] = 'PARAPHRASE'
            with self.assertRaisesRegex(Hold, 'REPAIR_CHANGED_VALID_CONTENT'):
                cloud._preserve_valid_fields(original, final, self.schema)

    def test_factual_kind_is_preserved_in_both_directions_during_format_repair(self):
        for original_kind, final_kind in [('PARAPHRASE', 'INFERENCE'), ('INFERENCE', 'PARAPHRASE')]:
            messages = repaired_trace()
            messages[1]['message']['content'][-1]['input']['claims'][0]['kind'] = original_kind
            messages[3]['message']['content'][-1]['input']['claims'][0]['kind'] = final_kind
            messages[-1]['structured_output'] = copy.deepcopy(messages[3]['message']['content'][-1]['input'])
            with self.assertRaisesRegex(Hold, 'REPAIR_CHANGED_VALID_CONTENT'): self.validate(messages)

    def test_typed_limitations_cannot_be_erased_while_another_field_is_repaired(self):
        messages=repaired_trace();first=messages[1]['message']['content'][-1]['input']
        first['limitations']=['A different typed limit must survive repair.']
        first['summary']['evidence_ids']=['D1Q999']
        with self.assertRaisesRegex(Hold,'REPAIR_CHANGED_VALID_CONTENT'):self.validate(messages)

    def test_provider_isolation_execution_and_trace_identity_fail_closed(self):
        variants=[]
        for key,value in [('model','another-model'),('tools',['Bash','StructuredOutput']),('mcp_servers',[{}]),
                          ('skills',['unexpected']),('additional_directories',['/tmp']),('apiKeySource','apiKey')]:
            messages=candidate_trace();messages[0][key]=value;variants.append(messages)
        messages=candidate_trace();messages[-1]['modelUsage'][cloud.MODEL_ID]['provider']='other';variants.append(messages)
        messages=candidate_trace();messages[-1]['terminal_reason']='max_turns';variants.append(messages)
        messages=candidate_trace();messages[2]['message']['content'][0]['tool_use_id']='wrong';variants.append(messages)
        messages=candidate_trace();messages.insert(1,{'type':'system','subtype':'hook_started'});variants.append(messages)
        messages=candidate_trace();messages[-1]['structured_output']['limitations']=['Different final output'];variants.append(messages)
        for messages in variants:
            with self.assertRaises(Hold):self.validate(messages)
        with self.assertRaisesRegex(Hold,'UNCLOSED_JSONL'):
            cloud._validate_response(encode_trace(candidate_trace())[:-1],self.profile,self.schema)

    def test_two_message_ceiling_order_and_no_server_tools_are_enforced(self):
        variants=[]
        messages=repaired_trace();extra=copy.deepcopy(messages[3]);extra['message']['id']='third';messages.insert(-1,extra);variants.append(messages)
        messages=repaired_trace();messages[2],messages[3]=messages[3],messages[2];variants.append(messages)
        messages=repaired_trace();messages[4]['message']['content'][0]['is_error']=True;variants.append(messages)
        messages=candidate_trace();messages[-1]['usage']['server_tool_use']['web_search_requests']=1;variants.append(messages)
        for messages in variants:
            with self.assertRaises(Hold):self.validate(messages)

    def test_usage_cost_and_observed_message_bounds_are_strict(self):
        for count in [True,0,8193]:
            messages=candidate_trace();messages[-1]['usage']['output_tokens']=count
            messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens']=count
            with self.assertRaisesRegex(Hold,'COMPLETION_LIMIT'):self.validate(messages)
        messages=repaired_trace();messages[-1]['usage']['output_tokens']=16384
        messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens']=16384
        self.validate(messages)
        messages[-1]['usage']['output_tokens']=16385;messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens']=16385
        with self.assertRaisesRegex(Hold,'COMPLETION_LIMIT'):self.validate(messages)
        messages=candidate_trace();messages[-1]['total_cost_usd']=2.01
        with self.assertRaisesRegex(Hold,'COST_LIMIT'):self.validate(messages)


class ClaudeGenerationEnvelopeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name).resolve()
        self.profile={'provider':cloud.PROVIDER,'model_id':cloud.MODEL_ID,'budget_usd_list':2,
            'cli':{'path':'/synthetic/never-called'},'test_double':True}
        for item in [patch.object(cloud,'profile_identity',return_value=self.profile),
                     patch.object(cloud,'check_auth',return_value={'test_double':True}),
                     patch.object(cloud,'_safe_env',return_value={'PATH':'/synthetic'}),
                     patch.object(cloud,'_check_managed_policy',return_value={'test_double':True}),
                     patch.object(generation,'generate',side_effect=AssertionError('No local fallback'))]:
            item.start();self.addCleanup(item.stop)

    def transport(self,args,prompt,*,cwd,stdout_path,stderr_path,started_path):
        self.assertEqual(list(cwd.iterdir()),[])
        write_once(stdout_path,encode_trace(candidate_trace()),raw=True);write_once(stderr_path,b'',raw=True)
        write_once(started_path,{'test_double':True})
        return {'exit_code':0,'failure':None,'error_types':[],'elapsed_seconds':.01,
            'stdout_eof':True,'stderr_eof':True,'leader_reaped':True,'same_process_group':True,
            'cleanup_verified':True,'input_bytes_sent':len(prompt)}

    def call(self,prefix='generation.0'):
        return cloud.generate_candidate('Synthetic selected evidence only.',schema=schema_value(),workdir=self.root,artifact_prefix=prefix)

    def test_success_preserves_worker_packet_and_private_hash_bound_trace(self):
        packet=self.root/'generation.0.request.json';write_once(packet,{'synthetic_worker_packet':True});before=packet.read_bytes()
        with patch.object(cloud,'_run_transport',side_effect=self.transport) as run:
            raw=self.call()
        run.assert_called_once();self.assertEqual(packet.read_bytes(),before)
        self.assertEqual(raw['finish_reason'],'stop');self.assertEqual(raw['generation_profile'],self.profile)
        self.assertEqual(strict_json(raw['text']),example_generated())
        for field in ['model','model_manifest','enable_thinking','review_profile','raw_text']:
            self.assertNotIn(field,raw)
        for item in raw['transport_artifacts']:
            verify_ref(item,self.root);self.assertEqual(Path(item['path']).stat().st_mode & 0o077,0)
        stdout=self.root/'generation.0.claude-generation.stdout.jsonl'
        self.assertIn(b'Private synthetic reasoning',stdout.read_bytes())
        self.assertNotIn('Private synthetic reasoning',raw['text'])
        with patch.object(cloud,'_run_transport') as run:
            with self.assertRaises((FileExistsError,Hold)):self.call()
            run.assert_not_called()

    def test_failed_transport_and_invalid_final_preserve_raw_before_hold_without_fallback(self):
        for index,update in enumerate([{'exit_code':1},{'failure':'SYNTHETIC_TIMEOUT'},
                {'stdout_eof':False},{'stderr_eof':1},{'leader_reaped':False},{'same_process_group':False},
                {'cleanup_verified':False},{'input_bytes_sent':1},{'error_types':['synthetic']} ]):
            def transport(*args,**kwargs):
                result=self.transport(*args,**kwargs);result.update(update);return result
            with patch.object(cloud,'_run_transport',side_effect=transport) as run:
                raw=self.call(f'generation.{index}')
            self.assertEqual(run.call_count,1);self.assertEqual(raw['finish_reason'],'hold');self.assertEqual(raw['text'],'')
            self.assertTrue(raw['error_codes']);self.assertTrue(raw['transport_artifacts'])
        def invalid(*args,**kwargs):
            result=self.transport(*args,**kwargs);kwargs['stdout_path'].write_bytes(b'not-json\n');return result
        with patch.object(cloud,'_run_transport',side_effect=invalid):raw=self.call('generation.invalid')
        self.assertEqual(raw['finish_reason'],'hold');self.assertTrue(raw['transport_artifacts'])

    def test_auth_schema_input_and_profile_drift_block_before_acceptance(self):
        with patch.object(cloud,'_run_transport') as transport:
            for prompt in ['', 'x'*(cloud.INPUT_LIMIT+1), None]:
                with self.assertRaises(Hold):cloud.generate_candidate(prompt,schema=schema_value(),workdir=self.root,artifact_prefix='bad')
            with self.assertRaises(Hold):cloud.generate_candidate('Synthetic',schema={},workdir=self.root,artifact_prefix='bad')
            with patch.object(cloud,'check_auth',side_effect=Hold('SYNTHETIC_AUTH')):
                with self.assertRaises(Hold):self.call()
            transport.assert_not_called()
        with patch.object(cloud,'profile_identity',side_effect=[self.profile,{**self.profile,'changed':True}]), \
             patch.object(cloud,'_run_transport',side_effect=self.transport):raw=self.call()
        self.assertEqual(raw['finish_reason'],'hold');self.assertIn('CLAUDE_GENERATION_PROFILE_CHANGED_DURING_CALL',raw['error_codes'])

    def test_unexpected_workdir_write_and_postcall_policy_presence_hold_with_trace(self):
        def wrote(*args,**kwargs):
            result=self.transport(*args,**kwargs);(kwargs['cwd']/'unexpected').write_text('synthetic');return result
        with patch.object(cloud,'_run_transport',side_effect=wrote):raw=self.call('generation.cwd')
        self.assertIn('CLAUDE_UNEXPECTED_CWD_CONTENT',raw['error_codes'])
        with patch.object(cloud,'_run_transport',side_effect=self.transport), \
             patch.object(cloud,'_check_managed_policy',side_effect=Hold('SYNTHETIC_POLICY_PRESENT')):
            raw=self.call('generation.policy')
        self.assertEqual(raw['finish_reason'],'hold');self.assertIn('SYNTHETIC_POLICY_PRESENT',raw['error_codes'])


if __name__=='__main__':unittest.main()
