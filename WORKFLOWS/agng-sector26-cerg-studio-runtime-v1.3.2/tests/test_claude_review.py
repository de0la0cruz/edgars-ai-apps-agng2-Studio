"""Cloud review boundaries using synthetic traces/processes; never calls Claude."""
import copy
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from cerg_studio import claude_review as cloud
from cerg_studio.candidate import Review
from cerg_studio.common import Hold, canonical, read_json, ref, strict_json, verify_ref, write_once


def review_value():
    return {'decision': 'PASS', 'grounded': True, 'preserves_qualifications': True,
        'avoids_truth_promotion': True, 'issues': [], 'rationale': 'Synthetic qualification only.',
        'per_claim': [{'claim_id': key, 'grounded': True, 'source_attribution_correct': True,
            'issues': [], 'rationale': 'Synthetic support for the exact selected statement.'}
            for key in ['summary', 'claims.0', 'claims.1', 'alternative', 'counterpressure']],
        'per_limitation': [{'limitation_id': 'limitations.0', 'supported': True, 'scope_correct': True,
            'issues': [], 'rationale': 'Synthetic limitation is consistent with all selected text and coverage.'}]}


def trace_messages():
    value = review_value()
    return [
        {'type': 'system', 'subtype': 'init', 'model': cloud.MODEL_ID,
            'claude_code_version': cloud.CLI_VERSION, 'tools': ['StructuredOutput'], 'mcp_servers': [],
            'skills': [], 'slash_commands': [], 'additional_directories': [], 'apiKeySource': 'none',
            'permissionMode': 'dontAsk', 'plugins': [{'name': name, 'path': 'builtin'} for name in sorted(cloud.BUILTIN_PLUGINS)]},
        {'type': 'assistant', 'message': {'id': 'synthetic-message', 'model': cloud.MODEL_ID,
            'content': [{'type': 'thinking', 'thinking': 'Private synthetic reasoning must not enter final output.'},
                        {'type': 'tool_use', 'id': 'synthetic-formatting', 'name': 'StructuredOutput', 'input': value}]}},
        {'type': 'user', 'message': {'content': [{'type': 'tool_result', 'tool_use_id': 'synthetic-formatting',
            'content': 'Synthetic structured output accepted', 'is_error': False}]}},
        {'type': 'result', 'subtype': 'success', 'is_error': False, 'terminal_reason': 'completed',
            'stop_reason': 'tool_use', 'num_turns': 2, 'permission_denials': [], 'subagent_stats': {'spawned': 0},
            'modelUsage': {cloud.MODEL_ID: {'provider': 'firstParty', 'canonicalModel': cloud.MODEL_ID, 'outputTokens': 250}},
            'usage': {'input_tokens': 50, 'output_tokens': 250, 'server_tool_use': {'web_search_requests': 0}},
            'total_cost_usd': .01, 'duration_api_ms': 10, 'structured_output': value},
    ]


def encode_trace(messages):
    return b''.join((json.dumps(message, separators=(',', ':')) + '\n').encode() for message in messages)


def repaired_trace_messages():
    messages = trace_messages()
    second_assistant = copy.deepcopy(messages[1])
    second_assistant['message']['id'] = 'synthetic-repair-message'
    second_assistant['message']['content'][-1]['id'] = 'synthetic-repair-formatting'
    second_result = copy.deepcopy(messages[2])
    second_result['message']['content'][0]['tool_use_id'] = 'synthetic-repair-formatting'
    messages[1]['message']['content'][-1]['input']['issues'] = 'Malformed string instead of required array'
    messages[2]['message']['content'][0].update(is_error=True,
        content='Output does not match required schema: /issues: must be array')
    terminal = messages[-1]
    terminal['structured_output'] = copy.deepcopy(second_assistant['message']['content'][-1]['input'])
    terminal['num_turns'] = 3
    terminal['usage']['output_tokens'] = 600
    terminal['modelUsage'][cloud.MODEL_ID]['outputTokens'] = 600
    return [*messages[:3], second_assistant, second_result, terminal]


class ClaudeProfileTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.cli = self.root / 'synthetic-cli'
        self.cli.write_bytes(b'fixture; never executed as Claude')
        self.sha = hashlib.sha256(self.cli.read_bytes()).hexdigest()
        for item in [patch.object(cloud, 'CLI_PATH', self.cli), patch.object(cloud, 'EXPECTED_CLI_SHA256', self.sha),
                     patch.object(cloud, '_check_managed_policy', return_value={'test_double': True, 'present': False})]:
            item.start(); self.addCleanup(item.stop)

    def test_profile_is_filesystem_only_and_binds_binary_schema_system_and_limits(self):
        with patch.object(cloud.subprocess, 'run', side_effect=AssertionError('No process allowed')):
            profile = cloud.profile_identity()
        self.assertEqual(profile['cli']['sha256'], self.sha)
        self.assertEqual(profile['provider'], 'anthropic_claude_cli')
        self.assertEqual(profile['model_id'], 'claude-opus-5-5')
        self.assertEqual(profile['effort'], 'high')
        self.assertEqual(profile['max_output_tokens'], 8192)
        self.assertEqual(profile['max_total_output_tokens'], 16384)
        self.assertEqual(profile['max_model_messages'], 2)
        self.assertEqual(profile['max_format_repairs'], 1)
        self.assertEqual(profile['reported_cli_turns'], [2, 3])
        self.assertEqual(profile['timeout_seconds'], 540)
        self.assertEqual(profile['review_schema_sha256'], hashlib.sha256(canonical(Review.model_json_schema())).hexdigest())
        self.assertEqual(profile['system_prompt_sha256'], hashlib.sha256(cloud.SYSTEM.encode()).hexdigest())
        self.assertEqual(profile['retries'], 0)

    def test_cli_hash_size_and_availability_are_checked_before_auth(self):
        self.cli.write_bytes(b'changed fixture binary')
        with self.assertRaisesRegex(Hold, 'CLAUDE_CLI_IDENTITY_MISMATCH'):
            cloud.profile_identity()
        with patch.object(cloud, 'MAX_CLI_BYTES', 1):
            with self.assertRaisesRegex(Hold, 'CLAUDE_CLI_SIZE_OR_TYPE'):
                cloud.profile_identity()
        self.cli.unlink()
        with self.assertRaisesRegex(Hold, 'CLAUDE_CLI_UNAVAILABLE'):
            cloud.profile_identity()

    def test_safe_environment_discards_provider_credentials_and_endpoint_overrides(self):
        incoming = {'PATH': '/synthetic/bin', 'HOME': '/synthetic/account', 'USER': 'fixture', 'TMPDIR': '/synthetic/tmp',
            'ANTHROPIC_API_KEY': 'synthetic-secret', 'CLAUDE_CODE_OAUTH_TOKEN': 'synthetic-secret',
            'ANTHROPIC_BASE_URL': 'https://invalid.example', 'AWS_ACCESS_KEY_ID': 'synthetic-secret',
            'CLAUDE_CODE_MAX_RETRIES': '9', 'HF_TOKEN': 'synthetic-secret'}
        with patch.dict(os.environ, incoming, clear=True):
            safe = cloud._safe_env()
        self.assertEqual(safe['HOME'], '/synthetic/account')
        self.assertEqual(safe['CLAUDE_CODE_MAX_RETRIES'], '0')
        self.assertEqual(safe['CLAUDE_CODE_MAX_OUTPUT_TOKENS'], '8192')
        for key in ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'AWS_ACCESS_KEY_ID', 'HF_TOKEN']:
            self.assertNotIn(key, safe)

    def test_auth_returns_only_redacted_first_party_max_metadata(self):
        value = {'loggedIn': True, 'authMethod': 'claude.ai', 'apiProvider': 'firstParty', 'subscriptionType': 'max',
            'email': 'synthetic-private@example.invalid', 'organization': 'synthetic-private', 'token': 'synthetic-private'}
        process = subprocess.CompletedProcess([], 0, canonical(value), b'')
        with patch.object(cloud.subprocess, 'run', return_value=process) as run:
            result = cloud.check_auth()
        self.assertEqual(result, {key: value[key] for key in ['loggedIn', 'authMethod', 'apiProvider', 'subscriptionType']})
        self.assertNotIn('synthetic-private', json.dumps(result))
        self.assertIn('--safe-mode', run.call_args.args[0])
        self.assertIn('--setting-sources', run.call_args.args[0])
        self.assertEqual(run.call_args.kwargs['timeout'], 20)

    def test_auth_rejects_missing_other_provider_and_oversized_results(self):
        base = {'loggedIn': True, 'authMethod': 'claude.ai', 'apiProvider': 'firstParty', 'subscriptionType': 'max'}
        variants = [{'loggedIn': False}, {'loggedIn': 1}, {'authMethod': 'apiKey'}, {'apiProvider': 'bedrock'}, {'subscriptionType': 'pro'}]
        for update in variants:
            with self.subTest(update=update), patch.object(cloud.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, canonical({**base, **update}), b'')):
                with self.assertRaises(Hold): cloud.check_auth()
        for value in [subprocess.CompletedProcess([], 1, b'{}', b''), subprocess.CompletedProcess([], 0, b'x' * 65537, b'')]:
            with patch.object(cloud.subprocess, 'run', return_value=value):
                with self.assertRaises(Hold): cloud.check_auth()

    def test_invocation_has_no_tools_mcp_settings_sessions_or_prompt_in_argv(self):
        schema = Review.model_json_schema()
        command = cloud._command(cloud.profile_identity(), schema)
        for key, value in [('--tools', ''), ('--mcp-config', '{"mcpServers":{}}'), ('--setting-sources', ''),
            ('--permission-mode', 'dontAsk'), ('--permission-prompts', 'none'), ('--effort', 'high'),
            ('--model', 'claude-opus-5-5'), ('--max-turns', '2')]:
            self.assertEqual(command[command.index(key) + 1], value)
        for flag in ['--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--no-chrome', '--disable-slash-commands']:
            self.assertIn(flag, command)
        self.assertEqual(strict_json(command[command.index('--json-schema') + 1]), schema)


class ClaudeManagedPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.paths = tuple(self.root / f'policy-{i}' for i in range(6))
        self.account = SimpleNamespace(pw_dir=str(self.root), pw_name='synthetic-user')
        patches = [patch.object(cloud.sys, 'platform', 'darwin'),
            patch.object(cloud.pwd, 'getpwuid', return_value=self.account),
            patch.dict(os.environ, {'HOME': str(self.root)}),
            patch.object(cloud, '_policy_paths', return_value=self.paths)]
        for item in patches: item.start(); self.addCleanup(item.stop)

    def test_requires_all_policy_paths_absent_without_reading_contents(self):
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('Policy contents must not be read')), \
             patch.object(Path, 'read_text', side_effect=AssertionError('Policy contents must not be read')):
            result = cloud._check_managed_policy()
        self.assertEqual(result['paths'], [str(p) for p in self.paths])
        self.assertIs(result['present'], False)
        self.assertIs(result['contents_read'], False)
        self.assertIs(result['policy_overrides'], False)

    def test_any_policy_file_or_directory_blocks_without_content_reads(self):
        for path in self.paths:
            with self.subTest(path=path.name):
                path.write_text('Synthetic managed policy; do not read')
                with patch.object(Path, 'read_text', side_effect=AssertionError('No policy read')):
                    with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_PRESENT'):
                        cloud._check_managed_policy()
                path.unlink()
        self.paths[0].mkdir()
        with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_PRESENT'):
            cloud._check_managed_policy()

    def test_broken_link_and_ancestor_link_cannot_masquerade_as_absence(self):
        self.paths[0].symlink_to(self.root / 'absent-target')
        with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_SYMLINK'):
            cloud._check_managed_policy()
        self.paths[0].unlink()
        real = self.root / 'real'; real.mkdir()
        link = self.root / 'linked'; link.symlink_to(real, target_is_directory=True)
        with patch.object(cloud, '_policy_paths', return_value=(link / 'absent-policy',)):
            with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_SYMLINK'):
                cloud._check_managed_policy()

    def test_unknown_lstat_error_and_nondirectory_ancestor_fail_closed(self):
        original = Path.lstat
        def denied(path, *args, **kwargs):
            if path == self.paths[0]: raise PermissionError('synthetic unknown policy status')
            return original(path, *args, **kwargs)
        with patch.object(Path, 'lstat', denied):
            with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_UNVERIFIED'):
                cloud._check_managed_policy()
        leaf = self.root / 'regular-file'; leaf.write_bytes(b'fixture')
        with patch.object(cloud, '_policy_paths', return_value=(leaf / 'policy',)):
            with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_UNVERIFIED'):
                cloud._check_managed_policy()

    def test_unqualified_platform_or_untrusted_home_blocks(self):
        with patch.object(cloud.sys, 'platform', 'linux'):
            with self.assertRaisesRegex(Hold, 'CLAUDE_POLICY_PLATFORM_UNQUALIFIED'):
                cloud._check_managed_policy()
        with patch.dict(os.environ, {'HOME': str(self.root / 'wrong-home')}):
            with self.assertRaisesRegex(Hold, 'CLAUDE_POLICY_HOME_MISMATCH'):
                cloud._check_managed_policy()

    def test_policy_blocks_profile_and_auth_before_cli_or_account_access(self):
        self.paths[0].write_text('fixture')
        with patch.object(cloud, '_cli_identity') as cli, patch.object(cloud.subprocess, 'run') as spawn:
            for call in [cloud.profile_identity, cloud.check_auth]:
                with self.assertRaisesRegex(Hold, 'CLAUDE_MANAGED_POLICY_PRESENT'): call()
        cli.assert_not_called(); spawn.assert_not_called()


class ClaudeTraceTests(unittest.TestCase):
    def setUp(self):
        self.profile = {'budget_usd_list': 2}

    def test_accepts_only_final_structured_review_without_private_reasoning(self):
        text, usage, billing = cloud._validate_response(encode_trace(trace_messages()), self.profile)
        self.assertEqual(strict_json(text), review_value())
        self.assertNotIn('Private synthetic reasoning', text)
        self.assertEqual(usage['output_tokens'], 250)
        self.assertEqual(billing['total_cost_usd_list'], .01)

    def test_rejects_truncated_duplicate_or_nonterminal_result(self):
        messages = trace_messages()
        variants = [encode_trace(messages).rstrip(b'\n'), encode_trace(messages + [messages[-1]]),
            encode_trace(messages + [{'type': 'system', 'subtype': 'later'}])]
        for raw in variants:
            with self.subTest(length=len(raw)), self.assertRaises(Hold):
                cloud._validate_response(raw, self.profile)

    def test_rejects_tools_settings_plugins_and_model_isolation_drift(self):
        variants = [{'tools': ['Read', 'StructuredOutput']}, {'mcp_servers': [{'name': 'unexpected'}]},
            {'skills': ['unexpected']}, {'slash_commands': ['unexpected']}, {'additional_directories': ['/tmp']},
            {'apiKeySource': 'environment'}, {'permissionMode': 'default'}, {'model': 'wrong-model'},
            {'claude_code_version': 'wrong-version'}, {'plugins': [{'name': 'unexpected', 'path': 'local'}]}]
        for updates in variants:
            messages = trace_messages(); messages[0].update(updates)
            with self.subTest(updates=updates), self.assertRaisesRegex(Hold, 'CLAUDE_ISOLATION_OR_MODEL_MISMATCH'):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_rejects_extra_model_messages_nonformatting_tools_and_wrong_provider(self):
        variants = []
        messages = trace_messages(); extra = copy.deepcopy(messages[1]); extra['message']['id'] = 'second'; messages.insert(2, extra); variants.append(messages)
        messages = trace_messages(); messages[1]['message']['content'][-1]['name'] = 'Bash'; variants.append(messages)
        messages = trace_messages(); messages[-1]['modelUsage'][cloud.MODEL_ID]['provider'] = 'thirdParty'; variants.append(messages)
        for messages in variants:
            with self.subTest(trace=messages[1]['message']['id']), self.assertRaises(Hold):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_rejects_extra_context_events_and_unbound_formatter_results(self):
        variants = []
        messages = trace_messages(); messages.insert(1, {'type': 'system', 'subtype': 'hook_response'}); variants.append(messages)
        messages = trace_messages(); messages.insert(1, {'type': 'unknown', 'data': 'unexpected context'}); variants.append(messages)
        messages = trace_messages(); messages[2]['message']['content'][0]['tool_use_id'] = 'wrong-call'; variants.append(messages)
        messages = trace_messages(); messages[2]['message']['content'][0]['is_error'] = True; variants.append(messages)
        messages = trace_messages(); del messages[2]; variants.append(messages)
        messages = trace_messages(); messages.insert(3, copy.deepcopy(messages[2])); variants.append(messages)
        for messages in variants:
            with self.subTest(events=len(messages)), self.assertRaises(Hold):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_rejects_incomplete_execution_permissions_subagents_and_server_tools(self):
        variants = [{'terminal_reason': 'max_tokens'}, {'stop_reason': 'max_tokens'}, {'num_turns': 3},
            {'permission_denials': ['unexpected']}, {'subagent_stats': {'spawned': 1}}, {'is_error': True},
            {'usage': {'output_tokens': 250, 'server_tool_use': {'web_search_requests': 1}}}]
        for updates in variants:
            messages = trace_messages(); messages[-1].update(updates)
            with self.subTest(updates=updates), self.assertRaises(Hold):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_rejects_token_cost_and_structured_output_mismatch(self):
        for output in [0, True, 8193, None]:
            messages = trace_messages(); messages[-1]['usage']['output_tokens'] = output
            with self.subTest(output=output), self.assertRaisesRegex(Hold, 'CLAUDE_COMPLETION_LIMIT'):
                cloud._validate_response(encode_trace(messages), self.profile)
        for cost in [True, -1, 2.01, None]:
            messages = trace_messages(); messages[-1]['total_cost_usd'] = cost
            with self.subTest(cost=cost), self.assertRaisesRegex(Hold, 'CLAUDE_COST_LIMIT'):
                cloud._validate_response(encode_trace(messages), self.profile)
        messages = trace_messages(); messages[-1]['structured_output'] = {**review_value(), 'rationale': 'Changed after formatting'}
        with self.assertRaisesRegex(Hold, 'CLAUDE_FORMATTED_OUTPUT_MISMATCH'):
            cloud._validate_response(encode_trace(messages), self.profile)


class ClaudeFormatterRepairTests(unittest.TestCase):
    def setUp(self):
        self.profile = {'budget_usd_list': 2}

    def test_one_recorded_schema_repair_accepts_only_the_second_actual_final(self):
        text, usage, metadata = cloud._validate_response(encode_trace(repaired_trace_messages()), self.profile)
        self.assertEqual(strict_json(text), review_value())
        self.assertEqual(usage['output_tokens'], 600)
        self.assertEqual(metadata['model_messages'], 2)
        self.assertEqual(metadata['formatter_schema_errors'], 1)
        self.assertIs(metadata['format_repair_performed'], True)
        self.assertEqual(metadata['reported_cli_turns'], 3)
        self.assertNotIn('Malformed string', text)

    def test_no_repair_records_one_message_and_no_schema_error(self):
        _, _, metadata = cloud._validate_response(encode_trace(trace_messages()), self.profile)
        self.assertEqual(metadata['model_messages'], 1)
        self.assertEqual(metadata['formatter_schema_errors'], 0)
        self.assertIs(metadata['format_repair_performed'], False)
        self.assertEqual(metadata['reported_cli_turns'], 2)

    def test_actual_k_failure_shape_remains_rejected_without_a_valid_repair(self):
        messages = trace_messages()
        messages[1]['message']['content'][-1]['input']['issues'] = 'Invalid issues string'
        messages[2]['message']['content'][0].update(is_error=True,
            content='Output does not match required schema: /issues: must be array')
        messages[-1].update(subtype='error_max_turns', is_error=True, terminal_reason='max_turns')
        messages[-1].pop('structured_output')
        with self.assertRaises(Hold):
            cloud._validate_response(encode_trace(messages), self.profile)

    def test_schema_valid_pass_or_revise_cannot_trigger_another_model_message(self):
        for decision in ['PASS', 'REVISE']:
            messages = repaired_trace_messages()
            value = review_value()
            value.update(decision=decision, grounded=decision == 'PASS')
            if decision == 'REVISE': value['issues'] = ['Synthetic unsupported scope requires revision.']
            messages[1]['message']['content'][-1]['input'] = value
            with self.subTest(decision=decision), self.assertRaisesRegex(Hold, 'CLAUDE_REPAIR_WITHOUT_SCHEMA_FAILURE'):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_arbitrary_failure_or_fabricated_schema_diagnostic_cannot_trigger_repair(self):
        variants = [{'is_error': False}, {'is_error': 1}, {'content': 'Provider overloaded'},
                    {'content': 'Semantic review requested REVISE'}, {'content': {'error': 'schema'}}]
        for updates in variants:
            messages = repaired_trace_messages(); messages[2]['message']['content'][0].update(updates)
            with self.subTest(updates=updates), self.assertRaisesRegex(Hold, 'CLAUDE_REPAIR_WITHOUT_FORMATTER_SCHEMA_ERROR'):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_second_invalid_schema_and_final_formatter_error_cannot_pass(self):
        messages = repaired_trace_messages()
        bad = {**review_value(), 'issues': 'Still invalid'}
        messages[3]['message']['content'][-1]['input'] = bad
        messages[-1]['structured_output'] = bad
        with self.assertRaises(ValueError):
            cloud._validate_response(encode_trace(messages), self.profile)
        messages = repaired_trace_messages(); messages[4]['message']['content'][0]['is_error'] = True
        with self.assertRaisesRegex(Hold, 'CLAUDE_FORMATTER_DID_NOT_ACCEPT'):
            cloud._validate_response(encode_trace(messages), self.profile)

    def test_third_model_message_reused_tool_id_and_reordered_correction_are_rejected(self):
        variants = []
        messages = repaired_trace_messages(); extra = copy.deepcopy(messages[3]); extra['message']['id'] = 'third-message'; messages.insert(-1, extra); variants.append(messages)
        messages = repaired_trace_messages(); messages[3]['message']['content'][-1]['id'] = 'synthetic-formatting'; messages[4]['message']['content'][0]['tool_use_id'] = 'synthetic-formatting'; variants.append(messages)
        messages = repaired_trace_messages(); messages[2], messages[3] = messages[3], messages[2]; variants.append(messages)
        messages = repaired_trace_messages(); messages[4]['message']['content'][0]['tool_use_id'] = 'not-the-correction'; variants.append(messages)
        for messages in variants:
            with self.subTest(events=len(messages)), self.assertRaises(Hold):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_malformed_negative_verdict_cannot_be_repaired_into_pass(self):
        variants = []
        messages = repaired_trace_messages(); messages[1]['message']['content'][-1]['input']['decision'] = 'REVISE'; variants.append(messages)
        for field in ['grounded', 'preserves_qualifications', 'avoids_truth_promotion']:
            messages = repaired_trace_messages(); messages[1]['message']['content'][-1]['input'][field] = False; variants.append(messages)
        for field in ['grounded', 'source_attribution_correct']:
            messages = repaired_trace_messages(); messages[1]['message']['content'][-1]['input']['per_claim'][0][field] = False; variants.append(messages)
        for messages in variants:
            with self.subTest(original=messages[1]['message']['content'][-1]['input']['decision']), \
                 self.assertRaisesRegex(Hold, 'CLAUDE_FORMAT_REPAIR_CHANGED_VERDICT'):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_formatter_cannot_erase_already_typed_global_or_claim_issues(self):
        global_issue = repaired_trace_messages()
        original = global_issue[1]['message']['content'][-1]['input']
        original['issues'] = ['Synthetic negative issue must survive structural repair.']
        original['per_claim'][1]['issues'] = 'Malformed per-claim field keeps this a schema repair.'
        claim_issue = repaired_trace_messages()
        claim_issue[1]['message']['content'][-1]['input']['per_claim'][0]['issues'] = [
            'Synthetic per-claim issue must not be erased.']
        for messages in [global_issue, claim_issue]:
            with self.subTest(global_issues=messages[1]['message']['content'][-1]['input']['issues']), \
                 self.assertRaisesRegex(Hold, 'CLAUDE_FORMAT_REPAIR_CHANGED_VERDICT'):
                cloud._validate_response(encode_trace(messages), self.profile)

    def test_formatter_cannot_drop_an_original_negative_claim_id(self):
        messages = repaired_trace_messages()
        original = messages[1]['message']['content'][-1]['input']
        original['per_claim'].append({'claim_id': 'original-negative', 'grounded': False,
            'source_attribution_correct': False, 'issues': ['Synthetic missing support'], 'rationale': 'Synthetic'})
        with self.assertRaisesRegex(Hold, 'CLAUDE_FORMAT_REPAIR_CHANGED_VERDICT'):
            cloud._validate_response(encode_trace(messages), self.profile)

    def test_repaired_negative_verdict_keeps_typed_findings_and_remains_revise(self):
        messages = repaired_trace_messages()
        negative = review_value()
        negative.update(decision='REVISE', grounded=False, issues=['Synthetic qualification omitted.'])
        negative['per_claim'][0].update(grounded=False, source_attribution_correct=False,
            issues=['Synthetic source attribution is unsupported.'])
        messages[1]['message']['content'][-1]['input'] = copy.deepcopy(negative)
        messages[1]['message']['content'][-1]['input']['issues'] = 'Synthetic qualification omitted.'
        messages[3]['message']['content'][-1]['input'] = copy.deepcopy(negative)
        messages[-1]['structured_output'] = copy.deepcopy(negative)
        text, _, metadata = cloud._validate_response(encode_trace(messages), self.profile)
        result = strict_json(text)
        self.assertEqual(result['decision'], 'REVISE')
        self.assertIs(result['per_claim'][0]['grounded'], False)
        self.assertIs(result['per_claim'][0]['source_attribution_correct'], False)
        self.assertIs(metadata['format_repair_performed'], True)

    def test_aggregate_usage_must_match_provider_and_observed_message_budget(self):
        messages = repaired_trace_messages()
        messages[-1]['usage']['output_tokens'] = 16384
        messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens'] = 16384
        cloud._validate_response(encode_trace(messages), self.profile)
        for tokens, provider_tokens in [(16385, 16385), (600, 599), (600, True), (True, True)]:
            messages = repaired_trace_messages()
            messages[-1]['usage']['output_tokens'] = tokens
            messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens'] = provider_tokens
            with self.subTest(tokens=tokens, provider_tokens=provider_tokens), self.assertRaisesRegex(Hold, 'CLAUDE_COMPLETION_LIMIT'):
                cloud._validate_response(encode_trace(messages), self.profile)
        messages = trace_messages(); messages[-1]['usage']['output_tokens'] = 8193
        messages[-1]['modelUsage'][cloud.MODEL_ID]['outputTokens'] = 8193
        with self.assertRaisesRegex(Hold, 'CLAUDE_COMPLETION_LIMIT'):
            cloud._validate_response(encode_trace(messages), self.profile)


class ClaudeEnvelopeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.profile = {'provider': cloud.PROVIDER, 'model_id': cloud.MODEL_ID, 'budget_usd_list': 2,
            'cli': {'path': '/synthetic/never-executed-cli'}, 'test_double': True}
        self.auth = {'loggedIn': True, 'authMethod': 'claude.ai', 'apiProvider': 'firstParty', 'subscriptionType': 'max'}
        for item in [patch.object(cloud, 'profile_identity', return_value=self.profile), patch.object(cloud, 'check_auth', return_value=self.auth),
                     patch.object(cloud, '_check_managed_policy', return_value={'test_double': True, 'present': False})]:
            item.start(); self.addCleanup(item.stop)

    def transport(self, args, prompt, *, cwd, stdout_path, stderr_path, started_path):
        self.assertEqual(list(cwd.iterdir()), [])
        write_once(stdout_path, encode_trace(trace_messages()), raw=True)
        write_once(stderr_path, b'', raw=True)
        write_once(started_path, {'test_double': True, 'pid': 123456})
        return {'exit_code': 0, 'failure': None, 'error_types': [], 'elapsed_seconds': .01,
            'stdout_eof': True, 'stderr_eof': True, 'leader_reaped': True, 'same_process_group': True,
            'cleanup_verified': True, 'input_bytes_sent': len(prompt)}

    def call(self, prefix='audit.0'):
        return cloud.generate_review('Synthetic question and selected evidence.', schema=Review.model_json_schema(),
            workdir=self.root, artifact_prefix=prefix)

    def test_success_preserves_worker_request_and_binds_all_private_transport_artifacts(self):
        path = self.root / 'audit.0.request.json'
        write_once(path, {'original_worker_packet': True}); before = path.read_bytes()
        with patch.object(cloud, '_run_transport', side_effect=self.transport):
            result = self.call()
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(result['finish_reason'], 'stop')
        self.assertEqual(strict_json(result['text']), review_value())
        self.assertGreaterEqual(len(result['transport_artifacts']), 6)
        for identity in result['transport_artifacts']:
            verify_ref(identity, self.root)
            self.assertEqual(Path(identity['path']).stat().st_mode & 0o777, 0o600)
        invocation = read_json(Path(result['invocation']['path']))
        self.assertIs(invocation['start_new_session'], False)
        self.assertEqual(invocation['auth'], self.auth)
        self.assertEqual(list(Path(invocation['cwd']).iterdir()), [])
        self.assertEqual(Path(invocation['cwd']).stat().st_mode & 0o777, 0o700)

    def test_refuses_duplicate_attempt_without_overwriting_evidence(self):
        with patch.object(cloud, '_run_transport', side_effect=self.transport) as transport:
            result = self.call(); snapshots = {i['path']: Path(i['path']).read_bytes() for i in result['transport_artifacts']}
            with self.assertRaises((Hold, OSError)):
                self.call()
        self.assertEqual(transport.call_count, 1)
        for path, data in snapshots.items(): self.assertEqual(Path(path).read_bytes(), data)

    def test_invalid_prompt_schema_prefix_never_launches_transport(self):
        variants = [('x' * (cloud.INPUT_LIMIT + 1), Review.model_json_schema(), 'audit.0'),
            ('', Review.model_json_schema(), 'audit.0'), ('synthetic', {}, 'audit.0'),
            ('synthetic', Review.model_json_schema(), '../escape')]
        with patch.object(cloud, '_run_transport') as transport:
            for prompt, schema, prefix in variants:
                with self.subTest(prefix=prefix, length=len(prompt)), self.assertRaises(Hold):
                    cloud.generate_review(prompt, schema=schema, workdir=self.root, artifact_prefix=prefix)
        transport.assert_not_called()

    def test_failed_transport_retains_actual_bytes_and_never_parses(self):
        def failed(*args, **kwargs):
            result = self.transport(*args, **kwargs)
            result.update(failure='CLAUDE_REVIEW_TIMEOUT', exit_code=-15, cleanup_verified=False)
            return result
        with patch.object(cloud, '_run_transport', side_effect=failed), patch.object(cloud, '_validate_response') as parse:
            result = self.call()
        self.assertEqual(result['finish_reason'], 'hold'); self.assertEqual(result['text'], '')
        self.assertIn('CLAUDE_REVIEW_TIMEOUT', result['error_codes']); parse.assert_not_called()
        self.assertTrue(any(Path(i['path']).suffix == '.jsonl' for i in result['transport_artifacts']))
        for identity in result['transport_artifacts']: verify_ref(identity, self.root)

    def test_incomplete_cleanup_and_changed_profile_cannot_claim_stop(self):
        for index, field in enumerate(['stdout_eof', 'stderr_eof', 'leader_reaped', 'same_process_group', 'cleanup_verified']):
            def incomplete(*args, **kwargs):
                value = self.transport(*args, **kwargs); value[field] = False; return value
            with self.subTest(field=field), patch.object(cloud, '_run_transport', side_effect=incomplete):
                self.assertEqual(self.call(f'audit.{index}')['finish_reason'], 'hold')
        with patch.object(cloud, '_run_transport', side_effect=self.transport), \
             patch.object(cloud, 'profile_identity', side_effect=[self.profile, {**self.profile, 'drift': True}]):
            result = self.call('audit.changed')
        self.assertEqual(result['finish_reason'], 'hold')
        self.assertIn('CLAUDE_PROFILE_CHANGED_DURING_CALL', result['error_codes'])

    def test_unexpected_workdir_content_or_bad_final_stays_private_and_holds(self):
        def writes_content(*args, **kwargs):
            value = self.transport(*args, **kwargs)
            (kwargs['cwd'] / 'unexpected.txt').write_text('Synthetic unexpected file')
            return value
        with patch.object(cloud, '_run_transport', side_effect=writes_content):
            result = self.call('audit.cwd')
        self.assertEqual(result['finish_reason'], 'hold'); self.assertIn('CLAUDE_UNEXPECTED_CWD_CONTENT', result['error_codes'])
        def bad_final(*args, **kwargs):
            value = self.transport(*args, **kwargs)
            kwargs['stdout_path'].write_bytes(b'{"truncated":')
            return value
        with patch.object(cloud, '_run_transport', side_effect=bad_final): result = self.call('audit.bad')
        self.assertEqual(result['finish_reason'], 'hold'); self.assertEqual(result['text'], '')
        for identity in result['transport_artifacts']: verify_ref(identity, self.root)

    def test_policy_appearance_after_transport_holds_and_preserves_actual_trace(self):
        with patch.object(cloud, '_run_transport', side_effect=self.transport), \
             patch.object(cloud, '_check_managed_policy', side_effect=Hold('CLAUDE_MANAGED_POLICY_PRESENT')):
            result = self.call()
        self.assertEqual(result['finish_reason'], 'hold')
        self.assertIn('CLAUDE_MANAGED_POLICY_PRESENT', result['error_codes'])
        for identity in result['transport_artifacts']: verify_ref(identity, self.root)


class ClaudeTransportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        guard = patch.object(cloud, '_check_managed_policy', return_value={'test_double': True, 'present': False})
        guard.start(); self.addCleanup(guard.stop)

    def transport(self, code):
        return cloud._run_transport([sys.executable, '-c', code], b'synthetic private input', cwd=self.root,
            stdout_path=self.root / 'stdout', stderr_path=self.root / 'stderr', started_path=self.root / 'started.json')

    def test_synthetic_child_stays_in_outer_group_and_is_reaped_after_both_eofs(self):
        result = self.transport('import sys; data=sys.stdin.buffer.read(); sys.stdout.buffer.write(b"synthetic stdout\\n"); sys.stderr.buffer.write(b"synthetic stderr\\n")')
        self.assertEqual(result['exit_code'], 0); self.assertIsNone(result['failure'])
        for field in ['stdout_eof', 'stderr_eof', 'leader_reaped', 'same_process_group', 'cleanup_verified']:
            self.assertIs(result[field], True)
        self.assertEqual(result['input_bytes_sent'], len(b'synthetic private input'))
        self.assertNotIn(read_json(self.root / 'started.json')['pid'], cloud._process_table())
        self.assertEqual((self.root / 'stdout').stat().st_mode & 0o777, 0o600)

    def test_synthetic_timeout_terminates_only_owned_leader_and_preserves_trace(self):
        with patch.object(cloud, 'TIMEOUT_SECONDS', .05):
            result = self.transport('import sys,time; sys.stdin.buffer.read(); print("synthetic before timeout",flush=True); time.sleep(10)')
        self.assertEqual(result['failure'], 'CLAUDE_REVIEW_TIMEOUT')
        self.assertIs(result['leader_reaped'], True); self.assertIs(result['cleanup_verified'], True)
        self.assertLess(result['elapsed_seconds'], 5)
        self.assertIn(b'synthetic before timeout', (self.root / 'stdout').read_bytes())

    def test_synthetic_output_limit_preserves_only_bounded_bytes(self):
        with patch.object(cloud, 'OUTPUT_LIMIT', 64):
            result = self.transport('import sys; sys.stdin.buffer.read(); sys.stdout.buffer.write(b"x"*4096)')
        self.assertEqual(result['failure'], 'CLAUDE_TRANSPORT_OUTPUT_LIMIT')
        self.assertLessEqual(sum((self.root / n).stat().st_size for n in ['stdout', 'stderr']), 64)
        self.assertIs(result['leader_reaped'], True)

    def test_eperm_is_not_treated_as_absence_for_a_live_owned_process(self):
        process = MagicMock(pid=123456); process.poll.return_value = None
        process.send_signal.side_effect = PermissionError('synthetic denied signal')
        with patch.object(cloud, '_process_table', return_value={123456: {'ppid': 1, 'pgid': 123456}}):
            with self.assertRaises(PermissionError): cloud._signal_leader(process, signal.SIGTERM)
        with patch.object(cloud, '_process_table', return_value={}): cloud._signal_leader(process, signal.SIGTERM)
        self.assertEqual(process.send_signal.call_count, 2)


if __name__ == '__main__':
    unittest.main()
