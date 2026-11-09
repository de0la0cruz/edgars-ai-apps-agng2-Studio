"""Doctor acceptance boundaries using synthetic temporary evidence, never inference.

All stage journals, artifact digests, status checks, and acceptance checks are
real. Only host/model/service readiness and temporary-repo adapters are mocked.
These fixtures are not installation or production validation receipts.
"""
import contextlib
import copy
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from cerg_studio import claude_generation, claude_review, cli, generation, runtime
import cerg_sources
from cerg_studio.common import Hold, canonical, read_json, ref, write_once


class CLIGenerationBudgetTests(unittest.TestCase):
    def test_run_default_and_explicit_budget_are_forwarded_without_model_calls(self):
        for extra, expected in [([], 8192), (['--max-tokens', '8192'], 8192)]:
            with self.subTest(extra=extra), patch.object(runtime, 'start', return_value={'test_double': True}) as start, \
                 contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(cli.main(['run', '--source', 'fixture.md', '--question', 'Synthetic question', *extra]), 0)
            start.assert_called_once_with(['fixture.md'], 'Synthetic question', run_id=None,
                max_tokens=expected, stop_after=None)

    def test_cli_rejects_unqualified_output_budgets_before_start(self):
        for value in ['256', '6144', '8191', '8193']:
            with patch.object(runtime, 'start') as start, contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit):
                    cli.main(['run', '--source', 'fixture.md', '--question', 'Synthetic', '--max-tokens', value])
            start.assert_not_called()


class DoctorAcceptanceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve() / 'synthetic-studio'
        self.root.mkdir()
        self.run_id = 'test-doctor-canary'
        original_run_root = runtime.run_root
        self.run = original_run_root(self.run_id, repo=self.root)
        self.run.mkdir(parents=True)
        self.model = self.root / 'synthetic-model'
        self.model.mkdir()
        write_once(self.model / 'MODEL_MANIFEST.json', {'test_double': True, 'model_never_loaded': True})
        self.manifest_ref = ref(self.model / 'MODEL_MANIFEST.json')
        self.review_profile = {'provider': 'anthropic_claude_cli', 'model_id': 'claude-opus-5-5',
            'effort': 'high', 'max_tokens': 8192, 'profile_sha256': 'd' * 64, 'test_double': True}
        java_home = self.root / 'synthetic-java'
        (java_home / 'bin').mkdir(parents=True)
        (java_home / 'bin/java').write_text('test fixture; never executed')
        jar = self.root / 'synthetic-spark.jar'
        jar.write_bytes(b'test fixture; never executed')
        self.extraction_profile = {'sha256': 'e' * 64, 'test_double': True}
        self.generation_profile = {**self.review_profile, 'role': 'generation_and_revision', 'input_limit_bytes': 131072}
        self.config = {'installed_local_model_path': str(self.model), 'generation_backend': 'anthropic_claude_cli', 'review_backend': 'anthropic_claude_cli',
            'java_home': str(java_home), 'spark_jars': [str(jar)],
            'ollama_endpoint': 'http://127.0.0.1:11434', 'embedding_model': 'synthetic-embedding:latest',
            'embedding_sha256': 'a' * 64, 'mode': 'TEST_DOUBLE_ONLY'}
        self.dependencies = {'test_double': True, 'no_native_dependencies_loaded': True, 'review_backend': self.review_profile, 'generation_backend': self.generation_profile}
        patches = [patch.object(runtime, 'REPO', self.root),
            patch.object(cerg_sources, 'profile_identity', return_value=self.extraction_profile),
            patch.object(runtime, 'settings', return_value=self.config),
            patch.object(runtime, 'run_root', side_effect=lambda name: original_run_root(name, repo=self.root)),
            patch.object(runtime, 'dependency_identity', return_value=self.dependencies),
            patch.object(cli.importlib.metadata, 'version', return_value='TEST_ONLY'),
            patch.object(generation, '_verify_model', side_effect=AssertionError('Unselected local model must never load')),
            patch.object(claude_review, 'profile_identity', return_value=self.review_profile),
            patch.object(claude_generation, 'generation_profile_identity', return_value=self.generation_profile),
            patch.object(claude_review, 'check_auth', return_value={'loggedIn': True, 'authMethod': 'claude.ai', 'apiProvider': 'firstParty', 'subscriptionType': 'max'}),
            patch.object(runtime, 'api', return_value={'models': [{
                'name': self.config['embedding_model'], 'digest': self.config['embedding_sha256']}]}),
            patch.object(cli.socket, 'create_connection', return_value=MagicMock()),
            patch.object(runtime, 'host_measurement', return_value={'test_double': True}),
            patch.object(runtime, 'worker', side_effect=AssertionError('Doctor tests must never start a model worker'))]
        for item in patches:
            item.start()
            self.addCleanup(item.stop)
        self.code = runtime.code_identity()
        write_once(self.run / 'plan.json', {'run_id': self.run_id, 'config': self.config, 'code': self.code,
            'generation_profile': self.generation_profile, 'dependencies': self.dependencies,
            'review_profile': self.review_profile,
            'question': 'Synthetic doctor binding test only.', 'sources': ['synthetic.md'], 'test_double': True})
        write_once(self.run / 'candidate.final.json', {'test_double': True, 'not_a_model_result': True})
        self.accepted_candidate = self.run / 'candidate.audit-revision.json'
        write_once(self.accepted_candidate, {'test_double': True, 'not_a_model_result': True, 'synthetic_revision': True})
        write_once(self.run / 'result.json', {'test_double': True, 'not_a_model_result': True,
            'candidate': ref(self.accepted_candidate), 'generation_profile': self.generation_profile, 'runtime_version': '1.3.2',
            'provider': 'anthropic_claude_cli', 'engine_evidence_scope': 'SELECTED_EXTRACTED_TEXT_ONLY',
            'network_scope': 'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW'})
        with contextlib.redirect_stdout(io.StringIO()):
            for name in runtime.STAGES:
                def action(stage_name=name):
                    path = self.run / (stage_name + '.synthetic.json')
                    write_once(path, {'test_double': True, 'stage': stage_name, 'not_production_evidence': True})
                    artifacts = [path]
                    if stage_name == 'complete':
                        artifacts += [self.run / 'candidate.final.json', self.accepted_candidate, self.run / 'result.json']
                    return {'test_double': True}, artifacts
                runtime.stage(self.run, name, action)
        self.receipts = self.root / 'runtime/studio-runtime-v1.3.2'
        self.receipts.mkdir(parents=True)
        self.install_path = self.receipts / 'installation.json'
        self.review_path = self.receipts / 'independent-review.synthetic.json'
        self.negative_path = self.receipts / 'negative-control.synthetic.json'
        self.positive_path = self.receipts / 'positive-control.synthetic.json'
        self.role_scope_path = self.receipts / 'role-scope-negative-control.synthetic.json'
        self.limitation_path = self.receipts / 'limitation-negative-control.synthetic.json'
        self.negative = {'test_double': True, 'schema': 'cerg-studio-qualified-claude-control-v3', 'qualification_status': 'INDEPENDENTLY_QUALIFIED', 'result': 'PASS', 'expected_decision': 'REVISE',
            'observed_decision': 'REVISE', 'known_defects_detected': True,
            'provider': 'anthropic_claude_cli', 'model_id': 'claude-opus-5-5',
            'review_profile': self.review_profile}
        self.positive = {'test_double': True, 'schema': 'cerg-studio-qualified-claude-control-v3', 'qualification_status': 'INDEPENDENTLY_QUALIFIED', 'result': 'PASS', 'expected_decision': 'PASS',
            'observed_decision': 'PASS', 'provider': 'anthropic_claude_cli', 'model_id': 'claude-opus-5-5',
            'review_profile': self.review_profile}
        self.role_scope = {**self.negative, 'synthetic_control': 'role_scope'}
        self.limitation = {**self.negative, 'synthetic_control': 'limitation'}
        self.review = {'test_double': True, 'schema': 'cerg-studio-independent-review-v1',
            'result': 'PASS', 'run_id': self.run_id,
            'candidate': ref(self.accepted_candidate), 'result_artifact': ref(self.run / 'result.json')}

    def _verified_model_fixture(self, path):
        if str(path) == str(self.model):
            return {'manifest_sha256': self.manifest_ref['sha256'], 'thinking_required': False, 'test_double': True}
        raise AssertionError('Unexpected model path in synthetic doctor test')

    def _install(self, *, review_updates=None, negative_updates=None, positive_updates=None,
                 role_scope_updates=None, limitation_updates=None, install_updates=None):
        """Refresh real digest bindings after a deliberate fixture mutation."""
        negative = {**self.negative, **(negative_updates or {})}
        self.negative_path.write_bytes(canonical(negative))
        negative_ref = ref(self.negative_path)
        positive = {**self.positive, **(positive_updates or {})}
        self.positive_path.write_bytes(canonical(positive))
        positive_ref = ref(self.positive_path)
        role_scope = {**self.role_scope, **(role_scope_updates or {})}
        self.role_scope_path.write_bytes(canonical(role_scope))
        role_scope_ref = ref(self.role_scope_path)
        limitation = {**self.limitation, **(limitation_updates or {})}
        self.limitation_path.write_bytes(canonical(limitation))
        limitation_ref = ref(self.limitation_path)
        review = {**self.review, 'review_negative_control': negative_ref,
            'review_positive_control': positive_ref, 'review_role_scope_negative_control': role_scope_ref,
            'review_limitation_negative_control': limitation_ref,
            **(review_updates or {})}
        self.review_path.write_bytes(canonical(review))
        installation = {'test_double': True, 'runtime_version': '1.3.2', 'code': self.code, 'canary_run_id': self.run_id,
            'canary_result': ref(self.run / 'result.json'),
            'generation_profile': self.generation_profile, 'extraction_profile': self.extraction_profile,
            'independent_canary_review': ref(self.review_path), 'review_profile': self.review_profile, 'review_negative_control': negative_ref,
            'review_positive_control': positive_ref, 'review_role_scope_negative_control': role_scope_ref,
            'review_limitation_negative_control': limitation_ref,
            **(install_updates or {})}
        self.install_path.write_bytes(canonical(installation))
        return installation

    def _assert_binding_rejected(self):
        result = cli.doctor()
        self.assertFalse(result['local_playable_verified'])
        self.assertFalse(result['ready_for_local_run'])
        self.assertIsNone(result['validated_installation'])
        self.assertIn('INSTALLATION_VERIFICATION_BINDING_INVALID', result['issues'])
        self.assertFalse(result['production_green'])
        self.assertFalse(result['canonical_admission'])
        return result

    def test_complete_alone_never_claims_verified_installation(self):
        self.assertEqual(runtime.status(self.run_id)['terminal'], 'CERG_LOCAL_COMPLETE')
        result = cli.doctor()
        self.assertTrue(result['dependencies_ready'])
        self.assertFalse(result['ready_for_local_run'])
        self.assertFalse(result['local_playable_verified'])
        self.assertIsNone(result['validated_installation'])
        self.install_path.write_bytes(canonical({'test_double': True, 'code': self.code, 'canary_run_id': self.run_id}))
        self._assert_binding_rejected()

    def test_exact_accepted_review_and_matching_controls_allow_verified(self):
        installation = self._install()
        result = cli.doctor()
        self.assertEqual(result['issues'], [])
        self.assertTrue(result['ready_for_local_run'])
        self.assertTrue(result['local_playable_verified'])
        self.assertEqual(result['validated_installation'], installation)
        self.assertNotEqual(self.review['candidate'], ref(self.run / 'candidate.final.json'))
        self.assertFalse(result['production_green'])
        self.assertFalse(result['canonical_admission'])

    def test_tampered_review_or_control_digest_is_rejected(self):
        for path in [self.review_path, self.negative_path, self.positive_path, self.role_scope_path]:
            with self.subTest(path=path.name):
                self._install()
                path.write_bytes(path.read_bytes() + b' ')
                self._assert_binding_rejected()

    def test_wrong_code_identity_is_rejected(self):
        self._install(install_updates={'code': {'synthetic-old-runtime': 'b' * 64}})
        self._assert_binding_rejected()

    def test_incomplete_real_stage_journal_cannot_pass_with_accepted_review(self):
        self._install()
        (self.run / 'complete.done.json').rename(self.run / 'complete.interrupted-test.json')
        self.assertEqual(runtime.status(self.run_id)['terminal'], 'CERG_LOCAL_INCOMPLETE')
        self._assert_binding_rejected()

    def test_wrong_review_run_schema_or_rejected_result_is_rejected(self):
        for updates in [{'run_id': 'some-other-run'}, {'schema': 'unrecognized-review'}, {'result': 'REJECTED'}]:
            with self.subTest(updates=updates):
                self._install(review_updates=updates)
                self._assert_binding_rejected()

    def test_review_must_reference_this_exact_candidate_and_result(self):
        alternate = self.receipts / 'different-artifact.synthetic.json'
        write_once(alternate, {'test_double': True, 'wrong_candidate_or_result': True})
        for field in ['candidate', 'result_artifact']:
            with self.subTest(field=field):
                self._install(review_updates={field: ref(alternate)})
                self._assert_binding_rejected()
        self._install(review_updates={'candidate': ref(self.run / 'candidate.final.json')})
        self._assert_binding_rejected()

    def test_review_negative_control_reference_must_match_installation(self):
        alternate = self.receipts / 'different-negative-control.synthetic.json'
        write_once(alternate, self.negative)
        self._install(review_updates={'review_negative_control': ref(alternate)})
        self._assert_binding_rejected()

    def test_negative_control_requires_rejection_of_known_defects_on_selected_model(self):
        for updates in [{'result': 'FAIL'}, {'expected_decision': 'PASS'}, {'observed_decision': 'PASS'},
                        {'known_defects_detected': False}, {'known_defects_detected': 1},
                        {'review_profile': {**self.review_profile, 'profile_sha256': 'c' * 64}}]:
            with self.subTest(updates=updates):
                self._install(negative_updates=updates)
                self._assert_binding_rejected()

    def test_positive_control_reference_required_in_installation_and_review(self):
        for location in ('installation', 'review'):
            with self.subTest(location=location):
                installation = self._install()
                if location == 'installation':
                    del installation['review_positive_control']
                else:
                    review = read_json(self.review_path)
                    del review['review_positive_control']
                    self.review_path.write_bytes(canonical(review))
                    installation['independent_canary_review'] = ref(self.review_path)
                self.install_path.write_bytes(canonical(installation))
                self._assert_binding_rejected()

    def test_missing_positive_control_artifact_is_rejected(self):
        self._install()
        self.positive_path.unlink()
        self._assert_binding_rejected()

    def test_review_positive_control_reference_must_match_installation(self):
        alternate = self.receipts / 'different-positive-control.synthetic.json'
        write_once(alternate, self.positive)
        self._install(review_updates={'review_positive_control': ref(alternate)})
        self._assert_binding_rejected()

    def test_positive_control_requires_acceptance_on_selected_model(self):
        for updates in [{'result': 'FAIL'}, {'expected_decision': 'REVISE'},
                        {'observed_decision': 'REVISE'}, {'review_profile': {**self.review_profile, 'profile_sha256': 'c' * 64}}]:
            with self.subTest(updates=updates):
                self._install(positive_updates=updates)
                self._assert_binding_rejected()

    def test_positive_control_reference_cannot_escape_repository(self):
        outside = self.root.parent / 'outside-positive-control.synthetic.json'
        write_once(outside, self.positive)
        identity = ref(outside)
        self._install(install_updates={'review_positive_control': identity},
                      review_updates={'review_positive_control': identity})
        self._assert_binding_rejected()

    def test_role_scope_control_reference_required_in_installation_and_review(self):
        for location in ('installation', 'review'):
            with self.subTest(location=location):
                installation = self._install()
                if location == 'installation':
                    del installation['review_role_scope_negative_control']
                else:
                    review = read_json(self.review_path)
                    del review['review_role_scope_negative_control']
                    self.review_path.write_bytes(canonical(review))
                    installation['independent_canary_review'] = ref(self.review_path)
                self.install_path.write_bytes(canonical(installation))
                self._assert_binding_rejected()

    def test_missing_role_scope_control_artifact_is_rejected(self):
        self._install()
        self.role_scope_path.unlink()
        self._assert_binding_rejected()

    def test_review_role_scope_control_reference_must_match_installation(self):
        alternate = self.receipts / 'different-role-scope-control.synthetic.json'
        write_once(alternate, self.role_scope)
        self._install(review_updates={'review_role_scope_negative_control': ref(alternate)})
        self._assert_binding_rejected()

    def test_role_scope_control_requires_known_defect_rejection_on_selected_model(self):
        for updates in [{'result': 'FAIL'}, {'expected_decision': 'PASS'}, {'observed_decision': 'PASS'},
                        {'known_defects_detected': False}, {'known_defects_detected': 1},
                        {'review_profile': {**self.review_profile, 'profile_sha256': 'c' * 64}}]:
            with self.subTest(updates=updates):
                self._install(role_scope_updates=updates)
                self._assert_binding_rejected()

    def test_role_scope_control_reference_cannot_escape_repository(self):
        outside = self.root.parent / 'outside-role-scope-control.synthetic.json'
        write_once(outside, self.role_scope)
        identity = ref(outside)
        self._install(install_updates={'review_role_scope_negative_control': identity},
                      review_updates={'review_role_scope_negative_control': identity})
        self._assert_binding_rejected()

    def test_every_control_requires_exact_provider_model_and_current_profile(self):
        for control in ['negative_updates', 'positive_updates', 'role_scope_updates']:
            for updates in [{'provider': 'local_mlx'}, {'model_id': 'another-model'},
                            {'review_profile': {**self.review_profile, 'effort': 'low'}},
                            {'review_profile': {**self.review_profile, 'max_tokens': 6144}},
                            {'review_profile': None}]:
                with self.subTest(control=control, updates=updates):
                    self._install(**{control: updates})
                    self._assert_binding_rejected()

    def test_every_control_requires_an_explicit_review_profile_field(self):
        for field, path in [('review_negative_control', self.negative_path),
                            ('review_positive_control', self.positive_path),
                            ('review_role_scope_negative_control', self.role_scope_path)]:
            with self.subTest(control=field):
                installation = self._install()
                control = read_json(path)
                del control['review_profile']
                path.write_bytes(canonical(control))
                installation[field] = ref(path)
                review = read_json(self.review_path)
                review[field] = ref(path)
                self.review_path.write_bytes(canonical(review))
                installation['independent_canary_review'] = ref(self.review_path)
                self.install_path.write_bytes(canonical(installation))
                self._assert_binding_rejected()

    def test_every_control_must_bind_review_model_not_generator_model(self):
        for control in ['negative_updates', 'positive_updates', 'role_scope_updates']:
            with self.subTest(control=control):
                self._install(**{control: {'model_id': 'Qwen/Qwen3-32B-MLX-4bit'}})
                self._assert_binding_rejected()

    def test_changed_cli_or_review_profile_blocks_verified_installation(self):
        self._install()
        with patch.object(claude_review, 'profile_identity', side_effect=Hold('CLAUDE_CLI_IDENTITY_MISMATCH')):
            result = cli.doctor()
        self.assertFalse(result['local_playable_verified'])
        self.assertFalse(result['ready_for_local_run'])
        self.assertIn('CLAUDE_REVIEW_PROFILE_OR_AUTH_NOT_VERIFIED', result['issues'])

    def test_installation_must_bind_current_cloud_profile(self):
        for value in [None, {}, {**self.review_profile, 'effort': 'low'}]:
            with self.subTest(profile=value):
                self._install(install_updates={'review_profile': value})
                self._assert_binding_rejected()

    def test_missing_existing_account_auth_blocks_even_when_generator_is_verified(self):
        self._install()
        with patch.object(claude_review, 'check_auth', side_effect=Hold('CLAUDE_ACCOUNT_NOT_AUTHENTICATED')):
            result = cli.doctor()
        self.assertFalse(result['local_playable_verified'])
        self.assertFalse(result['ready_for_local_run'])
        self.assertIn('CLAUDE_REVIEW_PROFILE_OR_AUTH_NOT_VERIFIED', result['issues'])

    def test_hybrid_readiness_never_requires_optional_next_weights(self):
        self._install()
        with patch.object(generation, '_verify_model', side_effect=AssertionError('Unselected local model must never load')) as verify_model:
            result = cli.doctor()
        verify_model.assert_not_called()
        self.assertTrue(result['local_playable_verified'])
        self.assertEqual(result['mode'], 'HYBRID_NONCANONICAL')
        self.assertEqual(result['network_scope'], 'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW')

    def test_independent_review_reference_cannot_escape_repository(self):
        outside = self.root.parent / 'outside-review.synthetic.json'
        self._install()
        outside.write_bytes(self.review_path.read_bytes())
        self._install(install_updates={'independent_canary_review': ref(outside)})
        self._assert_binding_rejected()

    def test_unavailable_optional_local_model_does_not_block_cloud_readiness(self):
        self._install()
        (self.model / 'MODEL_MANIFEST.json').unlink()
        result = cli.doctor()
        self.assertTrue(result['ready_for_local_run'])
        self.assertTrue(result['local_playable_verified'])
        self.assertFalse(result['checks']['optional_local_generation']['selected'])
        self.assertFalse(result['checks']['optional_local_generation']['manifest_present'])

    def test_generation_profile_authentication_failure_does_not_fall_back(self):
        self._install()
        with patch.object(claude_generation, 'generation_profile_identity', side_effect=Hold('SYNTHETIC_PROFILE_FAILURE')):
            result = cli.doctor()
        self.assertFalse(result['ready_for_local_run'])
        self.assertFalse(result['local_playable_verified'])
        self.assertIn('GENERATION_PROFILE_NOT_VERIFIED', result['issues'])

    def test_installation_requires_new_runtime_identity_result_and_extraction_profile(self):
        for update in [{'runtime_version': '1.2.0'}, {'runtime_version': '1.3.0'}, {'runtime_version': '1.3.1'}, {'extraction_profile': None}, {'canary_result': None}]:
            with self.subTest(update=update):
                self._install(install_updates=update)
                self._assert_binding_rejected()

    def test_new_limitation_control_cannot_be_missing_mismatched_or_unqualified(self):
        for update in [{'review_limitation_negative_control': None}, {'review_limitation_negative_control': {}}]:
            with self.subTest(update=update):
                self._install(install_updates=update); self._assert_binding_rejected()
        self._install(review_updates={'review_limitation_negative_control': None}); self._assert_binding_rejected()
        for update in [{'result':'REVISE'}, {'observed_decision':'PASS'}, {'known_defects_detected':False},
                       {'review_profile':{}}, {'provider':'wrong'}, {'model_id':'wrong'}, {'qualification_status':'INDEPENDENT_CALIBRATION_REVIEW_REQUIRED'}, {'schema':'mechanical-assessment'}]:
            with self.subTest(update=update):
                self._install(limitation_updates=update); self._assert_binding_rejected()

    def test_installation_requires_exact_selected_generation_profile(self):
        for value in [None, {}, self.review_profile]:
            with self.subTest(profile=value):
                self._install(install_updates={'generation_profile': value})
                self._assert_binding_rejected()

    def test_accepted_result_must_truthfully_bind_generation_profile_provider_and_scope(self):
        path = self.run / 'result.json'; original = read_json(path)
        for update in [{'generation_profile': None}, {'generation_profile': self.review_profile},
                       {'provider': 'local_mlx'}, {'network_scope': 'LOCAL_ONLY'},
                       {'runtime_version': '1.2.0'}, {'runtime_version': '1.3.0'}, {'runtime_version': '1.3.1'}, {'engine_evidence_scope': 'WHOLE_ORIGINAL_FILES'}]:
            with self.subTest(update=update):
                path.write_bytes(canonical({**original, **update}))
                # Refresh the final receipt so this test reaches the disclosure contract, not just the hash guard.
                done_path = self.run / 'complete.done.json'; done = read_json(done_path)
                done['artifacts'] = [ref(path) if item['path'] == str(path) else item for item in done['artifacts']]
                done_path.write_bytes(canonical(done))
                self.review['result_artifact'] = ref(path)
                self._install()
                self._assert_binding_rejected()


if __name__ == '__main__':
    unittest.main()
