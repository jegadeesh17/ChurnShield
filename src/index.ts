import Resolver from '@forge/resolver';

const panel = new Resolver();
panel.define('getImpact', () => ({ stub: true }));
export const panelHandler = panel.getDefinitions();

const admin = new Resolver();
admin.define('getSeedStatus', () => ({ stub: true }));
export const adminHandler = admin.getDefinitions();

const notImplemented = async () => ({ status: 'error', message: 'Not implemented' });

export const findCandidates = notImplemented;
export const linkRequests = notImplemented;
export const getDraftContext = notImplemented;
