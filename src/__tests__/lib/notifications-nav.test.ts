import { describe, expect, it } from 'vitest';
import { WORKSPACE_NAV, routeTitle } from '@/components/layout/nav';

describe('notifications navigation', () => {
  it('titles the page', () => {
    expect(routeTitle('/notifications')).toBe('Notifications');
  });
  it('is listed in the workspace nav, which also feeds the command palette', () => {
    expect(WORKSPACE_NAV.some((n) => n.href === '/notifications' && n.label === 'Notifications')).toBe(true);
  });
});
