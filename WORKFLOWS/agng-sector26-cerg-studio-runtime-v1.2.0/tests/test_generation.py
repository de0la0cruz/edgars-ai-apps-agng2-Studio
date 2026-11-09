"""Focused bounds, cancellation, and cleanup tests without model downloads."""
import hashlib
from collections import UserDict
import json
import os
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from cerg_studio import generation


class GenerationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        raw = b'synthetic model bytes'
        (self.root / 'model.safetensors').write_bytes(raw)
        (self.root / 'UPSTREAM_PIN.json').write_text('{}')
        (self.root / 'MODEL_MANIFEST.json').write_text(json.dumps({
            'schema': 'agng-studio-generation-model-v1', 'repo_id': 'Qwen/Qwen3-32B-MLX-4bit',
            'revision': 'ceb4c4aad0164033af0c8dd37a0641693d0d6321', 'license': 'apache-2.0', 'hashes_verified': True,
            'files': [{'path': 'model.safetensors', 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}]}))
        self.mx = SimpleNamespace(random=SimpleNamespace(seed=Mock()), reset_peak_memory=Mock(),
                                  get_active_memory=Mock(return_value=8), get_peak_memory=Mock(return_value=1024),
                                  get_cache_memory=Mock(return_value=0), synchronize=Mock(), clear_cache=Mock())
        self.tokenizer = SimpleNamespace(apply_chat_template=Mock(return_value=[1, 2, 3]))
        self.vocab = {10: 'Hello', 1001: '<think>', 1002: '</think>', 1003: '<|im_end|>',
                      1101: 'Private synthetic reasoning.', 1102: '\n\n{"decision":"PASS"}',
                      1103: '{"decision":', 1104: '\n\n', 1105: 'prefix', 1106: '\n'}
        self.tokenizer.encode = Mock(side_effect=lambda text, **kwargs: [1001 if text == '<think>' else 1002])
        self.tokenizer.decode = Mock(side_effect=lambda ids, **kwargs: ''.join(self.vocab[i] for i in ids))
        self.tokenizer.eos_token_ids = {1003}
        self.sampler = Mock()
        self.loader = Mock(return_value=(object(), self.tokenizer))

    def tearDown(self):
        self.tmp.cleanup()

    def backend(self, stream):
        return patch.object(generation, '_load_backend', return_value=(self.mx, self.loader, stream, self.sampler))

    def use_review_profile(self):
        """Only synthetic files/tokenizer; no downloaded model is ever loaded."""
        path = self.root / 'MODEL_MANIFEST.json'
        manifest = json.loads(path.read_text())
        manifest['repo_id'] = 'mlx-community/Qwen3-Next-80B-A3B-Thinking-4bit'
        manifest['revision'] = '9a2b46347bb170cb2924092175fa21554fe585a9'
        template = b'synthetic pinned template ending <think>\n'
        (self.root / 'chat_template.jinja').write_bytes(template)
        manifest['files'].append({'path': 'chat_template.jinja', 'bytes': len(template),
                                  'sha256': hashlib.sha256(template).hexdigest()})
        path.write_text(json.dumps(manifest))
        self.tokenizer.apply_chat_template.return_value = [1, 1001, 1106]
        self.tokenizer.encode.side_effect = lambda text, **kwargs: {
            '<think>': [1001], '</think>': [1002], '<think>\n': [1001, 1106]}[text]

    def response(self, text='Hello', count=1, reason='stop', token=10):
        return SimpleNamespace(text=text, token=token, prompt_tokens=3, generation_tokens=count, finish_reason=reason)

    def token_stream(self, ids, *, reason='stop', text_override=None):
        def stream(*args, **kwargs):
            for index, token in enumerate(ids, 1):
                text = '' if token == 1003 else self.vocab[token]
                yield self.response(text=text_override if text_override is not None else text,
                    count=index, reason=reason if index == len(ids) else None, token=token)
        return stream

    def test_success_reports_usage_and_releases_resources(self):
        with self.backend(lambda *a, **k: iter_generator(self.response())):
            result = generation.generate(self.root, 'A synthetic greeting', max_tokens=4)
        self.assertEqual(result['text'], 'Hello')
        self.assertEqual(result['raw_text'], 'Hello')
        self.assertEqual(result['raw_token_ids'], [10])
        self.assertFalse(result['enable_thinking'])
        self.assertTrue(result['final_extraction_completed'])
        self.assertEqual(result['token_usage']['total_tokens'], 4)
        self.assertTrue(result['unloaded'])
        self.assertEqual(result['finish_reason'], 'stop')
        self.assertEqual(result['prefill_step_size'], 2048)
        self.mx.synchronize.assert_called_once()
        self.mx.clear_cache.assert_called_once()
        self.assertFalse(self.loader.call_args.kwargs['trust_remote_code'])
        self.assertTrue(self.loader.call_args.kwargs['tokenizer_config']['local_files_only'])
        messages = self.tokenizer.apply_chat_template.call_args.args[0]
        self.assertEqual([m['role'] for m in messages], ['system', 'user'])
        self.assertEqual(messages[0]['content'], generation.SYSTEM_PROMPT)
        self.assertEqual(messages[1]['content'], 'A synthetic greeting')
        self.assertFalse(self.tokenizer.apply_chat_template.call_args.kwargs['enable_thinking'])
        self.sampler.assert_called_once_with(temp=0.7, top_p=0.8, top_k=20)

    def test_failure_still_releases_resources(self):
        def broken(*args, **kwargs):
            yield self.response()
            raise RuntimeError('synthetic failure')
        with self.backend(broken), self.assertRaisesRegex(RuntimeError, 'synthetic failure'):
            generation.generate(self.root, 'Synthetic')
        self.mx.clear_cache.assert_called_once()

    def test_pre_cancel_never_loads_model(self):
        event = threading.Event(); event.set()
        with self.backend(Mock()):
            result = generation.generate(self.root, 'Synthetic', cancel_event=event)
        self.loader.assert_not_called()
        self.assertEqual(result['finish_reason'], 'cancelled')
        self.assertEqual(result['token_usage']['completion_tokens'], 0)

    def test_mid_generation_cancellation_closes_stream(self):
        event = threading.Event(); closed = []
        def stream(*args, **kwargs):
            try:
                event.set()
                yield self.response(reason=None)
                raise AssertionError('Generation continued after cancellation')
            finally:
                closed.append(True)
        with self.backend(stream):
            result = generation.generate(self.root, 'Synthetic', cancel_event=event)
        self.assertEqual(result['finish_reason'], 'cancelled')
        self.assertEqual(closed, [True])
        self.mx.clear_cache.assert_called_once()

    def test_tampered_model_is_rejected_before_native_load(self):
        (self.root / 'model.safetensors').write_bytes(b'tampered')
        with patch.object(generation, '_load_backend') as backend, self.assertRaises(ValueError):
            generation.generate(self.root, 'Synthetic')
        backend.assert_not_called()

    def test_another_model_revision_is_rejected_before_native_load(self):
        path = self.root / 'MODEL_MANIFEST.json'
        manifest = json.loads(path.read_text())
        manifest['revision'] = 'f' * 40
        path.write_text(json.dumps(manifest))
        with patch.object(generation, '_load_backend') as backend, self.assertRaises(ValueError):
            generation.generate(self.root, 'Synthetic')
        backend.assert_not_called()

    def test_bounds_reject_unlimited_generation(self):
        for bad in (-1, 0, 4097, True):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                generation.generate(self.root, 'Synthetic', max_tokens=bad)

    def test_offline_flags_apply_before_backend_import_and_restore(self):
        def native_import():
            self.assertEqual(os.environ['HF_HUB_OFFLINE'], '1')
            self.assertEqual(os.environ['TRANSFORMERS_OFFLINE'], '1')
            return self.mx, self.loader, lambda *a, **k: iter_generator(self.response()), Mock()
        with patch.dict(os.environ, {'HF_HUB_OFFLINE': 'original'}, clear=True):
            with patch.object(generation, '_load_backend', side_effect=native_import):
                generation.generate(self.root, 'Synthetic')
            self.assertEqual(os.environ['HF_HUB_OFFLINE'], 'original')
            self.assertNotIn('TRANSFORMERS_OFFLINE', os.environ)

    def test_preflight_counts_batchencoding_input_ids_and_enforces_same_bound(self):
        from cerg_studio import runtime
        ids = list(range(generation.MAX_PROMPT_TOKENS + 1))
        self.tokenizer.apply_chat_template.return_value = UserDict({'input_ids': ids, 'attention_mask': [1] * len(ids)})
        with patch('transformers.AutoTokenizer.from_pretrained', return_value=self.tokenizer):
            with self.assertRaisesRegex(runtime.Hold, 'CONTEXT_TOO_LARGE'):
                runtime.prompt_tokens('Synthetic', self.root)
        self.assertEqual(generation.prompt_token_ids(self.tokenizer, 'Synthetic'), ids)
        self.assertFalse(self.tokenizer.apply_chat_template.call_args.kwargs['return_dict'])
        self.tokenizer.apply_chat_template.return_value = UserDict({'input_ids': [1, 2, 3], 'attention_mask': [1, 1, 1]})
        with patch('transformers.AutoTokenizer.from_pretrained', return_value=self.tokenizer):
            self.assertEqual(runtime.prompt_tokens('Synthetic', self.root), 3)

    def test_shared_token_normalization_rejects_nested_or_noninteger_ids(self):
        for invalid in ([], [[1, 2]], [True], ['1'], [-1], {'attention_mask': [1]}):
            with self.subTest(invalid=invalid):
                self.tokenizer.apply_chat_template.return_value = invalid
                with self.assertRaisesRegex(ValueError, 'flat list'):
                    generation.prompt_token_ids(self.tokenizer, 'Synthetic')

    def test_mode_is_a_strict_bool_before_template_or_native_load(self):
        for bad in (None, 0, 1, 'true', [], {}):
            with self.subTest(bad=bad), patch.object(generation, '_load_backend') as backend:
                with self.assertRaisesRegex(ValueError, 'enable_thinking'):
                    generation.generate(self.root, 'Synthetic', enable_thinking=bad)
                backend.assert_not_called()
                with self.assertRaisesRegex(ValueError, 'enable_thinking'):
                    generation.prompt_token_ids(self.tokenizer, 'Synthetic', enable_thinking=bad)
        self.tokenizer.apply_chat_template.assert_not_called()

    def test_thinking_preflight_and_generation_use_identical_template_mode(self):
        expected = generation.prompt_token_ids(self.tokenizer, 'Synthetic', enable_thinking=True)
        preflight = self.tokenizer.apply_chat_template.call_args
        with self.backend(self.token_stream([1001, 1101, 1002, 1102, 1003])):
            result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
        self.assertEqual(preflight, self.tokenizer.apply_chat_template.call_args)
        self.assertEqual(result['token_usage']['prompt_tokens'], len(expected))
        self.assertTrue(preflight.kwargs['enable_thinking'])
        self.assertFalse(preflight.kwargs['return_dict'])

    def test_complete_thinking_frame_preserves_raw_and_extracts_only_final_tokens(self):
        ids = [1001, 1101, 1002, 1102, 1003]
        with self.backend(self.token_stream(ids)):
            result = generation.generate(self.root, 'Synthetic', max_tokens=6144, enable_thinking=True)
        self.assertEqual(result['text'], self.vocab[1102])
        self.assertEqual(result['raw_text'], ''.join(self.vocab[i] for i in ids[:-1]))
        self.assertEqual(result['raw_token_ids'], ids)
        self.assertNotIn('reasoning', result['text'])
        self.assertTrue(result['enable_thinking'])
        self.assertTrue(result['final_extraction_completed'])
        self.assertEqual(result['generation_mode'], 'thinking')
        self.assertEqual(result['thinking']['closing_token_index'], 2)
        self.assertEqual(result['thinking']['reasoning_tokens'], 1)
        self.assertEqual(result['thinking']['opening_origin'], 'completion')
        self.assertEqual(result['thinking']['final_tokens'], 1)
        self.assertEqual(result['token_usage']['completion_tokens'], 5)
        self.sampler.assert_called_once_with(temp=0.6, top_p=0.95, top_k=20)
        self.tokenizer.decode.assert_called_with([1102], skip_special_tokens=False, clean_up_tokenization_spaces=False)
        self.mx.clear_cache.assert_called_once()

    def test_pinned_next_profile_requires_thinking_before_native_load(self):
        original = generation._verify_model(self.root)
        self.assertFalse(original['thinking_required'])
        self.assertFalse(original['thinking_open_in_prompt'])
        self.use_review_profile()
        metadata = generation._verify_model(self.root)
        self.assertTrue(metadata['thinking_required'])
        self.assertTrue(metadata['thinking_open_in_prompt'])
        self.assertNotEqual(metadata['manifest_sha256'], original['manifest_sha256'])
        with patch.object(generation, '_load_backend') as backend:
            with self.assertRaisesRegex(ValueError, 'requires thinking mode'):
                generation.generate(self.root, 'Synthetic', enable_thinking=False)
            backend.assert_not_called()

    def test_next_verified_prompt_opening_accepts_only_closed_completion_without_another_opener(self):
        self.use_review_profile()
        ids = [1101, 1002, 1102, 1003]
        stream = Mock(side_effect=self.token_stream(ids))
        with self.backend(stream):
            result = generation.generate(self.root, 'Synthetic', max_tokens=6144, enable_thinking=True)
        self.assertTrue(result['final_extraction_completed'])
        self.assertEqual(result['text'], self.vocab[1102])
        self.assertEqual(result['raw_token_ids'], ids)
        self.assertEqual(result['raw_text'], ''.join(self.vocab[i] for i in ids[:-1]))
        self.assertEqual(result['thinking']['opening_origin'], 'prompt')
        self.assertIsNone(result['thinking']['opening_token_index'])
        self.assertEqual(result['thinking']['prompt_opening_token_index'], 1)
        self.assertEqual(result['thinking']['closing_token_index'], 1)
        self.assertEqual(result['thinking']['reasoning_tokens'], 1)
        self.assertEqual(result['prefill_step_size'], 512)
        self.assertEqual(stream.call_args.kwargs['prefill_step_size'], 512)
        self.assertEqual(stream.call_args.kwargs['prompt'], [1, 1001, 1106])

    def test_next_prompt_opening_allows_immediate_genuine_close_and_no_reasoning(self):
        self.use_review_profile()
        with self.backend(self.token_stream([1002, 1102, 1003])):
            result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
        self.assertTrue(result['final_extraction_completed'])
        self.assertEqual(result['thinking']['closing_token_index'], 0)
        self.assertEqual(result['thinking']['reasoning_tokens'], 0)
        self.assertEqual(result['text'], self.vocab[1102])

    def test_next_cannot_assume_prompt_opening_without_exact_tokenized_template_suffix(self):
        self.use_review_profile()
        self.tokenizer.apply_chat_template.return_value = [1, 2, 3]
        stream = Mock()
        with self.backend(stream), self.assertRaisesRegex(ValueError, 'verified thinking prefix'):
            generation.generate(self.root, 'Synthetic', enable_thinking=True)
        stream.assert_not_called()
        self.mx.clear_cache.assert_called_once()

    def test_next_malformed_completion_frames_remain_raw_and_never_become_final(self):
        self.use_review_profile()
        cases = [([1001, 1101, 1002, 1102, 1003], 'THINKING_DUPLICATE_PROMPT_OPEN_FRAME'),
                 ([1101, 1003], 'THINKING_CLOSE_TOKEN_MISSING'),
                 ([1101, 1002, 1102, 1002, 1003], 'THINKING_CLOSE_FRAME_INVALID'),
                 ([1002, 1003], 'THINKING_FINAL_ANSWER_EMPTY')]
        for ids, error in cases:
            with self.subTest(error=error), self.backend(self.token_stream(ids)):
                result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
            self.assertEqual(result['raw_token_ids'], ids)
            self.assertEqual(result['text'], '')
            self.assertFalse(result['final_extraction_completed'])
            self.assertEqual(result['thinking']['framing_error'], error)
        with self.backend(self.token_stream([1101, 1003], text_override='</think>{"decision":"PASS"}')):
            result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
        self.assertIn('</think>', result['raw_text'])
        self.assertEqual(result['text'], '')
        self.assertFalse(result['final_extraction_completed'])

    def test_thinking_budget_is_bounded_and_explicit(self):
        self.assertEqual(generation.REVIEW_MAX_TOKENS, 6144)
        for mode, bad in ((False, 4097), (True, 6145), (True, True), (True, 0)):
            with self.subTest(mode=mode, bad=bad), self.assertRaises(ValueError):
                generation.generate(self.root, 'Synthetic', max_tokens=bad, enable_thinking=mode)

    def test_combined_native_context_bound_precedes_stream_generation(self):
        stream = Mock()
        with self.backend(stream), patch.object(generation, 'MAX_CONTEXT_TOKENS', 6146):
            with self.assertRaisesRegex(ValueError, 'native context'):
                generation.generate(self.root, 'Synthetic', max_tokens=6144, enable_thinking=True)
        stream.assert_not_called()
        self.mx.clear_cache.assert_called_once()

    def test_missing_or_malformed_frames_preserve_raw_but_never_expose_reasoning(self):
        cases = [([1101, 1002, 1102, 1003], 'THINKING_OPEN_TOKEN_MISSING'),
                 ([1105, 1001, 1101, 1002, 1102, 1003], 'THINKING_OPEN_FRAME_INVALID'),
                 ([1001, 1101, 1003], 'THINKING_CLOSE_TOKEN_MISSING'),
                 ([1001, 1101, 1002, 1102, 1002, 1003], 'THINKING_CLOSE_FRAME_INVALID'),
                 ([1001, 1002, 1001, 1102, 1003], 'THINKING_OPEN_FRAME_INVALID'),
                 ([1001, 1101, 1002, 1003], 'THINKING_FINAL_ANSWER_EMPTY'),
                 ([1001, 1101, 1002, 1104, 1003], 'THINKING_FINAL_ANSWER_EMPTY')]
        for ids, error in cases:
            with self.subTest(error=error), self.backend(self.token_stream(ids)):
                result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
            self.assertEqual(result['raw_token_ids'], ids)
            self.assertTrue(result['raw_text'])
            self.assertEqual(result['text'], '')
            self.assertFalse(result['final_extraction_completed'])
            self.assertEqual(result['thinking']['framing_error'], error)
            self.assertTrue(result['unloaded'])

    def test_printed_closing_text_without_genuine_token_cannot_complete_frame(self):
        ids = [1001, 1101, 1003]
        with self.backend(self.token_stream(ids, text_override='</think>{"decision":"PASS"}')):
            result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
        self.assertIn('</think>', result['raw_text'])
        self.assertEqual(result['text'], '')
        self.assertFalse(result['final_extraction_completed'])

    def test_thinking_one_token_limit_keeps_incomplete_raw_frame(self):
        with self.backend(self.token_stream([1001], reason='length')):
            result = generation.generate(self.root, 'Synthetic', max_tokens=1, enable_thinking=True)
        self.assertEqual(result['finish_reason'], 'length')
        self.assertEqual(result['raw_token_ids'], [1001])
        self.assertEqual(result['text'], '')
        self.assertFalse(result['final_extraction_completed'])

    def test_empty_reasoning_frame_is_valid_without_json_repair(self):
        with self.backend(self.token_stream([1001, 1002, 1103, 1003])):
            result = generation.generate(self.root, 'Synthetic', enable_thinking=True)
        self.assertTrue(result['final_extraction_completed'])
        self.assertEqual(result['thinking']['reasoning_tokens'], 0)
        self.assertEqual(result['text'], '{"decision":')

    def test_thinking_cancellation_preserves_raw_and_closes_stream(self):
        event = threading.Event(); closed = []
        def stream(*args, **kwargs):
            try:
                event.set()
                yield self.response(text='<think>', token=1001, reason=None)
                raise AssertionError('Generation continued after cancellation')
            finally:
                closed.append(True)
        with self.backend(stream):
            result = generation.generate(self.root, 'Synthetic', enable_thinking=True, cancel_event=event)
        self.assertEqual(result['finish_reason'], 'cancelled')
        self.assertFalse(result['final_extraction_completed'])
        self.assertEqual(result['raw_text'], '<think>')
        self.assertEqual(result['raw_token_ids'], [1001])
        self.assertEqual(result['text'], '')
        self.assertEqual(closed, [True])
        self.mx.clear_cache.assert_called_once()


def iter_generator(response):
    yield response


if __name__ == '__main__':
    unittest.main()
