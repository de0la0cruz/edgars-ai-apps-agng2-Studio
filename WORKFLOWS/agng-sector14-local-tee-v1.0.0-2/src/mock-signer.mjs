import { generateKeyPairSync, sign as signBytes } from 'node:crypto';
import { canonicalLine, digestCanonicalLine, sha256Hex } from './canonical.mjs';

export function createMockTestKeyPair() {
  return generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
}

export function mockNativeSigner({ requestTemplate, keyPair, monotonicNs, observedUtc, keyId = 'sector14-test-key' }) {
  if (!keyPair?.privateKey || !keyPair?.publicKey) throw new Error('TEST ONLY keyPair is required');
  if (requestTemplate.monotonic_continuous_ns !== 'AUTO' || requestTemplate.observed_utc !== 'AUTO') {
    throw new Error('Native signer request must delegate monotonic_continuous_ns and observed_utc using AUTO');
  }
  const signedRequest = {
    ...requestTemplate,
    monotonic_continuous_ns: String(monotonicNs),
    observed_utc: observedUtc,
  };
  const publicDer = keyPair.publicKey.export({ format: 'der', type: 'spki' });
  const signature = signBytes('sha256', Buffer.from(canonicalLine(signedRequest), 'utf8'), keyPair.privateKey);
  return {
    signed_request: signedRequest,
    signer: {
      provider: 'MOCK_TEST_ONLY',
      assurance: 'TEST_SOFTWARE_KEY_ONLY',
      algorithm: 'ECDSA_P256_SHA256_DER',
      key_id: keyId,
      public_key_spki_der_base64: publicDer.toString('base64'),
      public_key_spki_sha256: sha256Hex(publicDer),
      test_only: true,
    },
    signature: {
      state: 'SIGNED',
      encoding: 'DER_BASE64',
      canonicalization: 'AGNG_SORTED_JSON_UTF8_LF_V1',
      signed_request_digest: digestCanonicalLine(signedRequest),
      value_base64: signature.toString('base64'),
    },
  };
}
