import { expect, test } from '@playwright/test';
import { newContext } from '../../support/auth';

/**
 * Google sign-in, as `GET /health/capabilities` reports it: a missing key
 * disables it rather than breaking the app, and the capability read is how a
 * client finds out.
 */
test('capabilities reports whether Google sign-in is configured', async () => {
  const api = await newContext();

  const response = await api.get('/api/v1/health/capabilities', {
    failOnStatusCode: false,
  });

  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(typeof body.google_oauth).toBe('boolean');
});
