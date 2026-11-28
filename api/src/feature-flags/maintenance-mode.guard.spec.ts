import { ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { vi } from 'vitest';

import { FeatureFlagsService } from './feature-flags.service.js';
import { MaintenanceModeGuard } from './maintenance-mode.guard.js';

function contextFor(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('MaintenanceModeGuard', () => {
  const isEnabled = vi.fn();
  const flags = { isEnabled } as unknown as FeatureFlagsService;
  let guard: MaintenanceModeGuard;

  beforeEach(() => {
    vi.resetAllMocks();
    guard = new MaintenanceModeGuard(flags);
  });

  it('always allows an admin through, regardless of maintenance mode', async () => {
    isEnabled.mockResolvedValue(true);
    const req = { user: { role: 'admin' }, method: 'GET', path: '/thoughts' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    expect(isEnabled).not.toHaveBeenCalled();
  });

  it('always allows filing a report, even for a non-admin, during maintenance', async () => {
    isEnabled.mockResolvedValue(true);
    const req = { user: { role: 'user' }, method: 'POST', path: '/reports' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
  });

  it('always allows account deletion, even for a non-admin, during maintenance', async () => {
    isEnabled.mockResolvedValue(true);
    const req = { user: { role: 'user' }, method: 'DELETE', path: '/profiles/me' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
  });

  it('blocks a regular request from a non-admin when maintenance mode is on', async () => {
    isEnabled.mockResolvedValue(true);
    const req = { user: { role: 'user' }, method: 'POST', path: '/thoughts' };
    await expect(guard.canActivate(contextFor(req))).rejects.toThrow(ServiceUnavailableException);
  });

  it('allows everything when maintenance mode is off', async () => {
    isEnabled.mockResolvedValue(false);
    const req = { user: { role: 'user' }, method: 'POST', path: '/thoughts' };
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
  });

  it('blocks a guest (no user) when maintenance mode is on', async () => {
    isEnabled.mockResolvedValue(true);
    const req = { method: 'GET', path: '/thoughts' };
    await expect(guard.canActivate(contextFor(req))).rejects.toThrow(ServiceUnavailableException);
  });
});
